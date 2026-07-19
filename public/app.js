/* =========================================================
   DOCS BRAIN — app.js
   3-tier D3 force galaxy: Cluster → Subcluster → Document
   ========================================================= */

let appData = null;
let selectedNode = null;
let currentTransform = d3.zoomIdentity;
let simulation = null;
let allNodes = [], allLinks = [];
let nodeMap = {};
let svgRef, gRef, zoomRef;
let searchActive = false;
let searchMatches = [];
let searchIndex = 0;
let pinnedIds = JSON.parse(localStorage.getItem('docbrain_pinned') || '[]');
let recentItems = JSON.parse(localStorage.getItem('docbrain_recent') || '[]');

const ZOOM = { showSub: 0.28, showDocs: 0.55, showDocLabels: 1.0, showSubLabels: 0.45 };

// ─── INIT ─────────────────────────────────────────────────
async function init() {
  try {
    const res = await fetch('/api/docs');
    appData = await res.json();
    buildMap();
    updateBars();
    setTimeout(() => document.getElementById('loading').classList.add('hidden'), 700);
  } catch (e) {
    document.getElementById('loading').innerHTML =
      '<p style="color:#f87171;font-family:monospace">Error loading docs. Check server.</p>';
  }
}

// ─── BUILD MAP ────────────────────────────────────────────
function buildMap() {
  const wrap = document.getElementById('canvas-wrap');
  const W = wrap.clientWidth;
  const H = wrap.clientHeight;

  d3.select('#map-svg').selectAll('*').remove();

  svgRef = d3.select('#map-svg').attr('width', W).attr('height', H);
  const defs = svgRef.append('defs');
  addFilters(defs, appData.clusters);
  gRef = svgRef.append('g').attr('class', 'map-root');

  const { nodes, links } = flatten(appData);
  allNodes = nodes;
  allLinks = links;
  nodeMap = {};
  nodes.forEach(n => nodeMap[n.id] = n);

  simulation = d3.forceSimulation(nodes)
    .force('link', d3.forceLink(links)
      .id(d => d.id)
      .distance(d => d.linkType === 'cs' ? 230 : 105)
      .strength(d => d.linkType === 'cs' ? 0.12 : 0.45))
    .force('charge', d3.forceManyBody()
      .strength(d => d.type === 'cluster' ? -6000 : d.type === 'subcluster' ? -700 : -90))
    .force('collide', d3.forceCollide()
      .radius(d => d.radius + 12).strength(0.85).iterations(3))
    .force('center', d3.forceCenter(W / 2, H / 2))
    .force('x', d3.forceX(W / 2).strength(0.025))
    .force('y', d3.forceY(H / 2).strength(0.025))
    .alphaDecay(0.015).velocityDecay(0.35);

  // Layers — docs first so clusters render on top
  const gLinkCS  = gRef.append('g').attr('class', 'g-link-cs');
  const gLinkSD  = gRef.append('g').attr('class', 'g-link-sd').style('opacity', 0);
  const gDocs    = gRef.append('g').attr('class', 'g-docs').style('opacity', 0);
  const gSubs    = gRef.append('g').attr('class', 'g-subs').style('opacity', 0);
  const gClusters = gRef.append('g').attr('class', 'g-clusters');

  const linkCS = gLinkCS.selectAll('line').data(links.filter(l => l.linkType === 'cs'))
    .join('line').attr('class', 'link-cluster-sub');
  const linkSD = gLinkSD.selectAll('line').data(links.filter(l => l.linkType === 'sd'))
    .join('line').attr('class', 'link-sub-doc');

  // ── DOC NODES ──────────────────────────────────────────
  const docNodes = gDocs.selectAll('.doc-node')
    .data(nodes.filter(n => n.type === 'doc'))
    .join('g').attr('class', 'doc-node')
    .call(dragBehavior())
    .on('click', (ev, d) => { ev.stopPropagation(); selectNode(d); })
    .on('dblclick', (ev, d) => { ev.stopPropagation(); openDoc(d); })
    .on('contextmenu', (ev, d) => { ev.preventDefault(); ev.stopPropagation(); showEditModal(d); });

  docNodes.append('circle')
    .attr('r', d => d.radius)
    .attr('fill', d => d.color + '99')
    .attr('stroke', d => d.color)
    .attr('stroke-width', 1.5)
    .attr('stroke-opacity', 0.85);

  // Dashed ring = no URL
  docNodes.filter(d => !d.url).append('circle')
    .attr('r', d => d.radius + 5)
    .attr('fill', 'none')
    .attr('stroke', 'rgba(255,255,255,0.18)')
    .attr('stroke-width', 1)
    .attr('stroke-dasharray', '3 3')
    .attr('pointer-events', 'none');

  docNodes.append('text').attr('class', 'doc-label')
    .attr('text-anchor', 'middle').attr('dy', d => -(d.radius + 7))
    .attr('fill', 'rgba(255,255,255,0.75)')
    .attr('font-family', 'DM Mono,monospace').attr('font-size', '9px')
    .attr('pointer-events', 'none').style('opacity', 0)
    .text(d => truncate(d.label, 22));

  docNodes
    .on('mouseenter', function(ev, d) {
      d3.select(this).select('circle')
        .attr('r', d.radius * 1.35)
        .attr('filter', `url(#glow_${safeId(d.color)})`);
      d3.select(this).select('.doc-label').style('opacity', 1);
    })
    .on('mouseleave', function(ev, d) {
      if (!selectedNode || selectedNode.id !== d.id)
        d3.select(this).select('circle').attr('r', d.radius).attr('filter', null);
      d3.select(this).select('.doc-label')
        .style('opacity', currentTransform.k >= ZOOM.showDocLabels ? 1 : 0);
    });

  // ── SUBCLUSTER NODES ───────────────────────────────────
  const subNodes = gSubs.selectAll('.subcluster-node')
    .data(nodes.filter(n => n.type === 'subcluster'))
    .join('g').attr('class', 'subcluster-node')
    .call(dragBehavior())
    .on('click', (ev, d) => { ev.stopPropagation(); selectNode(d); })
    .on('contextmenu', (ev, d) => { ev.preventDefault(); ev.stopPropagation(); showEditModal(d); });

  subNodes.append('circle') // atmospheric halo
    .attr('r', d => d.radius + 16)
    .attr('fill', d => d.color + '06')
    .attr('stroke', d => d.color)
    .attr('stroke-opacity', 0.09).attr('stroke-width', 14)
    .attr('pointer-events', 'none');

  subNodes.append('circle')
    .attr('r', d => d.radius)
    .attr('fill', d => d.color + '18')
    .attr('stroke', d => d.color)
    .attr('stroke-width', 1.5).attr('stroke-opacity', 0.5);

  subNodes.append('text').attr('class', 'sub-label')
    .attr('text-anchor', 'middle').attr('dy', '0.35em')
    .attr('fill', 'rgba(255,255,255,0.82)')
    .attr('font-family', 'DM Mono,monospace').attr('font-size', '10px').attr('font-weight', '500')
    .attr('pointer-events', 'none').style('opacity', 0)
    .text(d => truncate(d.label, 18));

  subNodes
    .on('mouseenter', function(ev, d) {
      d3.select(this).selectAll('circle').filter((_, i) => i === 1)
        .attr('r', d.radius * 1.08).attr('filter', `url(#glow_${safeId(d.color)})`);
    })
    .on('mouseleave', function(ev, d) {
      if (!selectedNode || selectedNode.id !== d.id)
        d3.select(this).selectAll('circle').filter((_, i) => i === 1)
          .attr('r', d.radius).attr('filter', null);
    });

  // ── CLUSTER NODES ──────────────────────────────────────
  const clusterNodes = gClusters.selectAll('.cluster-node')
    .data(nodes.filter(n => n.type === 'cluster'))
    .join('g').attr('class', 'cluster-node')
    .call(dragBehavior())
    .on('click', (ev, d) => { ev.stopPropagation(); selectNode(d); })
    .on('contextmenu', (ev, d) => { ev.preventDefault(); ev.stopPropagation(); showEditModal(d); });

  clusterNodes.append('circle') // outer atmosphere
    .attr('r', d => d.radius + 32)
    .attr('fill', d => d.color + '05')
    .attr('stroke', d => d.color).attr('stroke-opacity', 0.07).attr('stroke-width', 28)
    .attr('pointer-events', 'none');

  clusterNodes.append('circle') // glow ring
    .attr('r', d => d.radius + 9)
    .attr('fill', 'none').attr('stroke', d => d.color)
    .attr('stroke-opacity', 0.22).attr('stroke-width', 7)
    .attr('filter', d => `url(#glow_${safeId(d.color)})`)
    .attr('pointer-events', 'none');

  clusterNodes.append('circle') // main body
    .attr('class', 'cluster-main-circle')
    .attr('r', d => d.radius)
    .attr('fill', d => `url(#grad_${d.id})`)
    .attr('stroke', d => d.color).attr('stroke-width', 2).attr('stroke-opacity', 0.7)
    .attr('filter', d => `url(#glow_${safeId(d.color)})`);

  clusterNodes.append('text') // emoji
    .attr('text-anchor', 'middle').attr('dy', '-0.55em')
    .attr('font-size', '26px').attr('pointer-events', 'none')
    .text(d => d.data.emoji || '');

  clusterNodes.append('text').attr('class', 'cluster-label') // label
    .attr('text-anchor', 'middle').attr('dy', '1.4em')
    .attr('fill', 'rgba(255,255,255,0.95)')
    .attr('font-family', 'Syne,sans-serif').attr('font-size', '18px').attr('font-weight', '800')
    .attr('pointer-events', 'none').text(d => d.label);

  clusterNodes
    .on('mouseenter', function(ev, d) {
      d3.select(this).select('.cluster-main-circle')
        .transition().duration(180)
        .attr('r', d.radius * 1.07)
        .attr('filter', `url(#glow_strong_${safeId(d.color)})`);
    })
    .on('mouseleave', function(ev, d) {
      if (!selectedNode || selectedNode.id !== d.id)
        d3.select(this).select('.cluster-main-circle')
          .transition().duration(180)
          .attr('r', d.radius)
          .attr('filter', `url(#glow_${safeId(d.color)})`);
    });

  // ── TICK ───────────────────────────────────────────────
  simulation.on('tick', () => {
    linkCS.attr('x1', d => d.source.x).attr('y1', d => d.source.y)
          .attr('x2', d => d.target.x).attr('y2', d => d.target.y);
    linkSD.attr('x1', d => d.source.x).attr('y1', d => d.source.y)
          .attr('x2', d => d.target.x).attr('y2', d => d.target.y);
    docNodes.attr('transform', d => `translate(${d.x},${d.y})`);
    subNodes.attr('transform', d => `translate(${d.x},${d.y})`);
    clusterNodes.attr('transform', d => `translate(${d.x},${d.y})`);
  });

  // ── ZOOM ───────────────────────────────────────────────
  zoomRef = d3.zoom().scaleExtent([0.06, 6])
    .on('zoom', ev => {
      currentTransform = ev.transform;
      gRef.attr('transform', ev.transform);
      const k = ev.transform.k;

      const subOp      = smoothStep(ZOOM.showSub,       ZOOM.showSub + 0.2,       k);
      const docOp      = smoothStep(ZOOM.showDocs,      ZOOM.showDocs + 0.25,     k);
      const subLabelOp = smoothStep(ZOOM.showSubLabels, ZOOM.showSubLabels + 0.2, k);
      const docLabelOp = smoothStep(ZOOM.showDocLabels, ZOOM.showDocLabels + 0.3, k);

      gSubs.style('opacity', subOp);
      gLinkSD.style('opacity', subOp * 0.5);
      gDocs.style('opacity', docOp);
      gSubs.selectAll('.sub-label').style('opacity', subLabelOp);
      gDocs.selectAll('.doc-label').style('opacity', docLabelOp);

      // Keep cluster labels ~16px on screen regardless of zoom level
      const labelPx = Math.min(42, Math.max(13, 16 / k));
      gClusters.selectAll('.cluster-label').attr('font-size', `${labelPx}px`);
      // Also scale emoji inversely so it stays visible
      const emojiPx = Math.min(52, Math.max(20, 24 / k));
      gClusters.selectAll('.cluster-node text').filter((d, i) => i === 0).attr('font-size', `${emojiPx}px`);

      document.getElementById('zoom-indicator').textContent = Math.round(k * 100) + '%';
    });

  svgRef.call(zoomRef);
  svgRef.on('click', () => deselect());

  setTimeout(() => fitView(false), 900);
}

// ─── FLATTEN HIERARCHY ───────────────────────────────────
function flatten(data) {
  const nodes = [], links = [];
  data.clusters.forEach(cluster => {
    nodes.push({ id: cluster.id, label: cluster.label, type: 'cluster',
      color: cluster.color, radius: 96, data: cluster });
    cluster.subclusters.forEach(sub => {
      const r = Math.max(38, Math.min(58, 34 + sub.docs.length * 2));
      nodes.push({ id: sub.id, label: sub.label, type: 'subcluster',
        parentId: cluster.id, color: cluster.color, clusterColor: cluster.color,
        radius: r, data: sub });
      links.push({ source: cluster.id, target: sub.id, linkType: 'cs' });
      sub.docs.forEach(doc => {
        nodes.push({ id: doc.id, label: doc.label, url: doc.url || '',
          type: 'doc', parentId: sub.id, clusterParentId: cluster.id,
          color: cluster.color, clusterColor: cluster.color, radius: 16, data: doc });
        links.push({ source: sub.id, target: doc.id, linkType: 'sd' });
      });
    });
  });
  return { nodes, links };
}

// ─── SVG FILTERS & GRADIENTS ─────────────────────────────
function addFilters(defs, clusters) {
  const colors = [...new Set(clusters.map(c => c.color))];
  colors.forEach(color => {
    const id = safeId(color);
    // Soft glow
    const f = defs.append('filter').attr('id', `glow_${id}`)
      .attr('x', '-50%').attr('y', '-50%').attr('width', '200%').attr('height', '200%');
    f.append('feGaussianBlur').attr('stdDeviation', '5').attr('result', 'blur');
    const m = f.append('feMerge');
    m.append('feMergeNode').attr('in', 'blur');
    m.append('feMergeNode').attr('in', 'SourceGraphic');
    // Strong glow
    const fs = defs.append('filter').attr('id', `glow_strong_${id}`)
      .attr('x', '-60%').attr('y', '-60%').attr('width', '220%').attr('height', '220%');
    fs.append('feGaussianBlur').attr('stdDeviation', '11').attr('result', 'blur');
    const ms = fs.append('feMerge');
    ms.append('feMergeNode').attr('in', 'blur');
    ms.append('feMergeNode').attr('in', 'SourceGraphic');
  });
  clusters.forEach(c => {
    const grad = defs.append('radialGradient').attr('id', `grad_${c.id}`)
      .attr('cx', '35%').attr('cy', '35%').attr('r', '65%');
    grad.append('stop').attr('offset', '0%')
      .attr('stop-color', lightenColor(c.color, 0.35)).attr('stop-opacity', 0.28);
    grad.append('stop').attr('offset', '100%')
      .attr('stop-color', c.color).attr('stop-opacity', 0.07);
  });
}

// ─── ZOOM HELPERS ────────────────────────────────────────
function fitView(animate) {
  const wrap = document.getElementById('canvas-wrap');
  const W = wrap.clientWidth, H = wrap.clientHeight;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  allNodes.filter(n => n.type === 'cluster').forEach(n => {
    x0 = Math.min(x0, n.x - n.radius - 50);
    y0 = Math.min(y0, n.y - n.radius - 50);
    x1 = Math.max(x1, n.x + n.radius + 50);
    y1 = Math.max(y1, n.y + n.radius + 50);
  });
  const scale = Math.min(W / (x1 - x0), H / (y1 - y0), 0.65);
  const tx = W / 2 - scale * ((x0 + x1) / 2);
  const ty = H / 2 - scale * ((y0 + y1) / 2);
  const t = d3.zoomIdentity.translate(tx, ty).scale(scale);
  (animate ? svgRef.transition().duration(600).ease(d3.easeCubicOut) : svgRef)
    .call(zoomRef.transform, t);
}

function resetView() {
  const wrap = document.getElementById('canvas-wrap');
  const W = wrap.clientWidth, H = wrap.clientHeight;
  svgRef.transition().duration(500)
    .call(zoomRef.transform, d3.zoomIdentity.translate(W/2, H/2).scale(0.35));
}

function flyTo(node) {
  const wrap = document.getElementById('canvas-wrap');
  const W = wrap.clientWidth, H = wrap.clientHeight;
  const k = node.type === 'cluster' ? 0.5 : node.type === 'subcluster' ? 1.2 : 2.2;
  svgRef.transition().duration(500).ease(d3.easeCubicOut)
    .call(zoomRef.transform,
      d3.zoomIdentity.translate(W/2 - k * node.x, H/2 - k * node.y).scale(k));
}

// ─── DRAG ────────────────────────────────────────────────
function dragBehavior() {
  return d3.drag()
    .on('start', (ev, d) => { if (!ev.active) simulation.alphaTarget(0.3).restart(); d.fx = d.x; d.fy = d.y; })
    .on('drag',  (ev, d) => { d.fx = ev.x; d.fy = ev.y; })
    .on('end',   (ev, d) => { if (!ev.active) simulation.alphaTarget(0); d.fx = null; d.fy = null; });
}

// ─── SELECTION ───────────────────────────────────────────
function selectNode(d) {
  selectedNode = d;
  showNodePanel(d);
  if (d.type === 'doc') addToRecent(d);
}

function deselect() {
  selectedNode = null;
  document.getElementById('node-panel').classList.add('hidden');
}

function showNodePanel(d) {
  const panel = document.getElementById('node-panel');
  panel.classList.remove('hidden');

  const badge = document.getElementById('np-type-badge');
  badge.className = `np-badge type-${d.type}`;
  badge.textContent = d.type === 'cluster' ? '🌐 Cluster' : d.type === 'subcluster' ? '📁 Subcategory' : '📄 Document';

  document.getElementById('np-title').textContent = d.label;

  // Parent breadcrumb
  const parentEl = document.getElementById('np-parent');
  if (d.type === 'doc') {
    const sub = nodeMap[d.parentId];
    const cluster = sub ? nodeMap[sub.parentId] : null;
    parentEl.textContent = cluster && sub ? `${cluster.data.emoji || ''} ${cluster.label} › ${sub.label}` : '';
  } else if (d.type === 'subcluster') {
    const cluster = nodeMap[d.parentId];
    parentEl.textContent = cluster ? `${cluster.data.emoji || ''} ${cluster.label}` : '';
  } else {
    const docCount = d.data.subclusters.reduce((a, s) => a + s.docs.length, 0);
    parentEl.textContent = `${d.data.subclusters.length} subcategories · ${docCount} docs`;
  }

  // URL
  const urlWrap = document.getElementById('np-url-wrap');
  const urlLink = document.getElementById('np-url-link');
  const noUrl   = document.getElementById('np-no-url');
  if (d.type === 'doc') {
    urlWrap.classList.remove('hidden');
    if (d.url) {
      urlLink.href = d.url; urlLink.classList.remove('hidden'); noUrl.classList.add('hidden');
    } else {
      urlLink.classList.add('hidden'); noUrl.classList.remove('hidden');
    }
  } else { urlWrap.classList.add('hidden'); }

  // Children list
  const childrenWrap = document.getElementById('np-children-wrap');
  const childrenList = document.getElementById('np-children-list');
  childrenList.innerHTML = '';
  if (d.type === 'cluster') {
    childrenWrap.classList.remove('hidden');
    d.data.subclusters.forEach(sub => {
      const item = document.createElement('div');
      item.className = 'np-child-item';
      item.textContent = `📁 ${sub.label} (${sub.docs.length})`;
      item.onclick = () => { const sn = nodeMap[sub.id]; if (sn) { selectNode(sn); flyTo(sn); }};
      childrenList.appendChild(item);
    });
  } else if (d.type === 'subcluster') {
    childrenWrap.classList.remove('hidden');
    d.data.docs.forEach(doc => {
      const item = document.createElement('div');
      item.className = 'np-child-item';
      item.textContent = `${doc.url ? '📄' : '○'} ${doc.label}`;
      item.onclick = () => { const dn = nodeMap[doc.id]; if (dn) { selectNode(dn); flyTo(dn); }};
      childrenList.appendChild(item);
    });
  } else { childrenWrap.classList.add('hidden'); }

  // Pin button label
  document.getElementById('np-pin').textContent = pinnedIds.includes(d.id) ? '📌 Pinned' : '📌 Pin';
}

function openDoc(d) {
  if (d.url) {
    addToRecent(d);
    window.open(d.url, '_blank', 'noopener');
  } else {
    toast('No URL linked yet — right-click to edit', 'error');
  }
}

// ─── SEARCH ──────────────────────────────────────────────
function doSearch(query) {
  if (!query.trim()) { clearSearch(); return; }
  searchActive = true;
  const q = query.toLowerCase();

  searchMatches = allNodes.filter(n => n.label.toLowerCase().includes(q));
  searchIndex = 0;

  gRef.selectAll('.cluster-node, .subcluster-node, .doc-node')
    .classed('search-dim', d => !d.label.toLowerCase().includes(q))
    .classed('search-highlight', d => d.label.toLowerCase().includes(q));

  updateSearchCounter();
}

function navigateSearch(dir) {
  if (!searchMatches.length) return;
  searchIndex = (searchIndex + dir + searchMatches.length) % searchMatches.length;
  updateSearchCounter();
  flyTo(searchMatches[searchIndex]);
  selectNode(searchMatches[searchIndex]);
}

function updateSearchCounter() {
  const counter = document.getElementById('search-counter');
  if (!counter) return;
  if (!searchActive || searchMatches.length === 0) {
    counter.style.display = 'none';
    return;
  }
  counter.style.display = 'flex';
  counter.querySelector('.sc-current').textContent = searchIndex + 1;
  counter.querySelector('.sc-total').textContent = searchMatches.length;
}

function clearSearch() {
  searchActive = false;
  searchMatches = [];
  searchIndex = 0;
  gRef && gRef.selectAll('.cluster-node, .subcluster-node, .doc-node')
    .classed('search-dim', false).classed('search-highlight', false);
  updateSearchCounter();
}

// ─── SAVE DATA ───────────────────────────────────────────
async function saveData() {
  try {
    const res = await fetch('/api/docs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(appData)
    });
    const j = await res.json();
    if (j.success) { toast('Saved ✓', 'success'); return true; }
    toast('Save failed', 'error'); return false;
  } catch (e) { toast('Network error', 'error'); return false; }
}

function genId(prefix) {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2,5)}`;
}

// ─── DELETE NODE ─────────────────────────────────────────
function deleteNode(nodeId) {
  if (!confirm('Delete this item? This cannot be undone.')) return;
  const node = nodeMap[nodeId];
  if (!node) return;
  if (node.type === 'cluster') {
    appData.clusters = appData.clusters.filter(c => c.id !== nodeId);
  } else if (node.type === 'subcluster') {
    const cluster = appData.clusters.find(c => c.id === node.parentId);
    if (cluster) cluster.subclusters = cluster.subclusters.filter(s => s.id !== nodeId);
  } else {
    const sub = nodeMap[node.parentId];
    if (sub) {
      const cl = appData.clusters.find(c => c.id === sub.parentId);
      if (cl) { const sd = cl.subclusters.find(s => s.id === node.parentId);
        if (sd) sd.docs = sd.docs.filter(d => d.id !== nodeId); }
    }
  }
  deselect();
  saveData().then(ok => { if (ok) buildMap(); });
}

// ─── UPDATE NODE ─────────────────────────────────────────
function updateNode(nodeId, changes) {
  const node = nodeMap[nodeId];
  if (!node) return;
  if (node.type === 'cluster') {
    const c = appData.clusters.find(c => c.id === nodeId);
    if (c) { c.label = changes.label; if (changes.emoji) c.emoji = changes.emoji; if (changes.color) c.color = changes.color; }
  } else if (node.type === 'subcluster') {
    for (const cl of appData.clusters) {
      const s = cl.subclusters.find(s => s.id === nodeId);
      if (s) {
        s.label = changes.label;
        if (changes.parentId && changes.parentId !== node.parentId) {
          cl.subclusters = cl.subclusters.filter(ss => ss.id !== nodeId);
          const newCl = appData.clusters.find(c => c.id === changes.parentId);
          if (newCl) newCl.subclusters.push(s);
        }
        break;
      }
    }
  } else {
    for (const cl of appData.clusters) {
      for (const s of cl.subclusters) {
        const doc = s.docs.find(d => d.id === nodeId);
        if (doc) {
          doc.label = changes.label;
          doc.url = changes.url || '';
          if (changes.parentId && changes.parentId !== node.parentId) {
            s.docs = s.docs.filter(d => d.id !== nodeId);
            for (const cl2 of appData.clusters) {
              const ns = cl2.subclusters.find(ss => ss.id === changes.parentId);
              if (ns) { ns.docs.push(doc); break; }
            }
          }
          break;
        }
      }
    }
  }
  saveData().then(ok => { if (ok) buildMap(); });
}

// ─── ADD NODE ────────────────────────────────────────────
function addNode(type, label, url, parentClusterId, parentSubId, emoji, color) {
  if (type === 'cluster') {
    appData.clusters.push({ id: genId('cl'), label, emoji: emoji || '📁',
      color: color || '#6366f1', subclusters: [] });
  } else if (type === 'subcluster') {
    const cl = appData.clusters.find(c => c.id === parentClusterId);
    if (cl) cl.subclusters.push({ id: genId('s'), label, docs: [] });
  } else {
    for (const cl of appData.clusters) {
      const s = cl.subclusters.find(s => s.id === parentSubId);
      if (s) { s.docs.push({ id: genId('d'), label, url: url || '' }); break; }
    }
  }
  saveData().then(ok => { if (ok) { buildMap(); toast(`"${label}" added ✓`, 'success'); }});
}

// ─── EDIT MODAL ──────────────────────────────────────────
function showEditModal(node) {
  if (!node) node = selectedNode;
  if (!node) return;

  document.getElementById('modal-title').textContent =
    node.type === 'cluster' ? 'Edit Cluster' : node.type === 'subcluster' ? 'Edit Subcategory' : 'Edit Document';
  document.getElementById('edit-label').value = node.label;

  document.getElementById('edit-url-group').style.display    = node.type === 'doc'     ? '' : 'none';
  document.getElementById('edit-emoji-group').style.display  = node.type === 'cluster' ? '' : 'none';
  document.getElementById('edit-color-group').style.display  = node.type === 'cluster' ? '' : 'none';
  document.getElementById('edit-parent-group').style.display = node.type !== 'cluster' ? '' : 'none';

  if (node.type === 'doc') document.getElementById('edit-url').value = node.url || '';
  if (node.type === 'cluster') {
    document.getElementById('edit-emoji').value = node.data.emoji || '';
    document.getElementById('edit-color').value = node.color;
  }

  const parentSel = document.getElementById('edit-parent');
  parentSel.innerHTML = '';
  if (node.type === 'subcluster') {
    appData.clusters.forEach(c => {
      const o = document.createElement('option');
      o.value = c.id; o.textContent = `${c.emoji || ''} ${c.label}`;
      o.selected = c.id === node.parentId;
      parentSel.appendChild(o);
    });
  } else if (node.type === 'doc') {
    appData.clusters.forEach(c => c.subclusters.forEach(s => {
      const o = document.createElement('option');
      o.value = s.id; o.textContent = `${c.label} › ${s.label}`;
      o.selected = s.id === node.parentId;
      parentSel.appendChild(o);
    }));
  }

  document.getElementById('modal-overlay').classList.remove('hidden');
  setTimeout(() => document.getElementById('edit-label').focus(), 50);

  document.getElementById('modal-save').onclick = () => {
    const label = document.getElementById('edit-label').value.trim();
    if (!label) { toast('Name cannot be empty', 'error'); return; }
    updateNode(node.id, {
      label,
      url: document.getElementById('edit-url').value.trim(),
      parentId: document.getElementById('edit-parent').value,
      emoji: document.getElementById('edit-emoji').value.trim(),
      color: document.getElementById('edit-color').value
    });
    closeEditModal();
  };
}

function closeEditModal() { document.getElementById('modal-overlay').classList.add('hidden'); }

// ─── ADD MODAL ───────────────────────────────────────────
function showAddModal(preType, preClusterId, preSubId) {
  let selectedType = preType || 'doc';

  const updateFields = () => {
    document.getElementById('add-url-group').style.display        = selectedType === 'doc'         ? '' : 'none';
    document.getElementById('add-cluster-group').style.display    = selectedType !== 'cluster'      ? '' : 'none';
    document.getElementById('add-sub-group').style.display        = selectedType === 'doc'         ? '' : 'none';
    document.getElementById('add-emoji-group').style.display      = selectedType === 'cluster'      ? '' : 'none';
    document.getElementById('add-color-group').style.display      = selectedType === 'cluster'      ? '' : 'none';

    const clSel = document.getElementById('add-cluster-select');
    clSel.innerHTML = '';
    appData.clusters.forEach(c => {
      const o = document.createElement('option');
      o.value = c.id; o.textContent = `${c.emoji || ''} ${c.label}`;
      o.selected = c.id === preClusterId;
      clSel.appendChild(o);
    });

    const updateSubs = () => {
      const subSel = document.getElementById('add-sub-select');
      subSel.innerHTML = '';
      const cl = appData.clusters.find(c => c.id === clSel.value);
      if (cl) cl.subclusters.forEach(s => {
        const o = document.createElement('option');
        o.value = s.id; o.textContent = s.label;
        o.selected = s.id === preSubId;
        subSel.appendChild(o);
      });
    };
    clSel.onchange = updateSubs;
    updateSubs();
  };

  document.querySelectorAll('.type-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.type === selectedType);
    btn.onclick = () => {
      selectedType = btn.dataset.type;
      document.querySelectorAll('.type-btn').forEach(b => b.classList.toggle('active', b.dataset.type === selectedType));
      updateFields();
    };
  });

  updateFields();
  document.getElementById('add-label').value = '';
  document.getElementById('add-url').value   = '';
  document.getElementById('add-emoji').value = '📁';
  document.getElementById('add-color').value = '#6366f1';

  document.getElementById('add-modal-overlay').classList.remove('hidden');
  setTimeout(() => document.getElementById('add-label').focus(), 50);

  document.getElementById('add-modal-save').onclick = () => {
    const label = document.getElementById('add-label').value.trim();
    if (!label) { toast('Name cannot be empty', 'error'); return; }
    addNode(
      selectedType,
      label,
      document.getElementById('add-url').value.trim(),
      document.getElementById('add-cluster-select').value,
      document.getElementById('add-sub-select').value,
      document.getElementById('add-emoji').value.trim(),
      document.getElementById('add-color').value
    );
    closeAddModal();
  };
}

function closeAddModal() { document.getElementById('add-modal-overlay').classList.add('hidden'); }

// ─── PINS & RECENT ───────────────────────────────────────
function addToRecent(d) {
  if (!d.url) return;
  recentItems = recentItems.filter(r => r.id !== d.id);
  recentItems.unshift({ id: d.id, label: d.label, url: d.url });
  if (recentItems.length > 8) recentItems.pop();
  localStorage.setItem('docbrain_recent', JSON.stringify(recentItems));
  updateBars();
}

function togglePin(nodeId) {
  const node = nodeMap[nodeId] || allNodes.find(n => n.id === nodeId);
  if (!node) return;
  if (pinnedIds.includes(nodeId)) {
    pinnedIds = pinnedIds.filter(id => id !== nodeId);
    toast('Unpinned', 'success');
  } else {
    pinnedIds.push(nodeId);
    toast('Pinned ✓', 'success');
  }
  localStorage.setItem('docbrain_pinned', JSON.stringify(pinnedIds));
  if (selectedNode && selectedNode.id === nodeId)
    document.getElementById('np-pin').textContent = pinnedIds.includes(nodeId) ? '📌 Pinned' : '📌 Pin';
  updateBars();
}

function updateBars() {
  // Pinned bar
  const pinnedBar   = document.getElementById('pinned-bar');
  const pinnedItems = document.getElementById('pinned-items');
  pinnedItems.innerHTML = '';
  const validPins = pinnedIds.filter(id => allNodes.find(n => n.id === id));
  if (validPins.length > 0) {
    pinnedBar.classList.remove('hidden');
    validPins.forEach(id => {
      const node = allNodes.find(n => n.id === id);
      if (!node) return;
      const chip = document.createElement('a');
      chip.className = 'pinned-chip';
      chip.textContent = node.label;
      chip.href = node.url || '#';
      if (node.url) { chip.target = '_blank'; chip.rel = 'noopener'; }
      else { chip.onclick = ev => { ev.preventDefault(); flyTo(node); selectNode(node); }; }
      pinnedItems.appendChild(chip);
    });
  } else {
    pinnedBar.classList.add('hidden');
  }

  // Recent bar
  const recentBar   = document.getElementById('recent-bar');
  const recentEl    = document.getElementById('recent-items');
  recentEl.innerHTML = '';
  if (recentItems.length > 0) {
    recentBar.classList.remove('hidden');
    recentItems.forEach(r => {
      const chip = document.createElement('a');
      chip.className = 'recent-chip';
      chip.textContent = r.label;
      chip.href = r.url;
      chip.target = '_blank';
      chip.rel = 'noopener';
      recentEl.appendChild(chip);
    });
  } else {
    recentBar.classList.add('hidden');
  }

  // Adjust canvas top based on visible bars
  const hasPinned = validPins.length > 0;
  const hasRecent = recentItems.length > 0;
  const topOffset = 56 + (hasPinned ? 36 : 0) + (hasRecent ? 36 : 0);
  document.getElementById('canvas-wrap').style.top = topOffset + 'px';
}

// ─── TOAST ───────────────────────────────────────────────
let toastTimer = null;
function toast(msg, type) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.className = `toast ${type || ''}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hidden'), 2800);
}

// ─── UTILS ───────────────────────────────────────────────
function truncate(str, max) { return str.length > max ? str.slice(0, max - 1) + '…' : str; }
function safeId(str) { return str.replace('#', ''); }
function smoothStep(edge0, edge1, x) {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}
function lightenColor(hex, amount) {
  const n = parseInt(hex.replace('#', ''), 16);
  const r = Math.min(255, (n >> 16) + Math.round(255 * amount));
  const g = Math.min(255, ((n >> 8) & 0xff) + Math.round(255 * amount));
  const b = Math.min(255, (n & 0xff) + Math.round(255 * amount));
  return `#${r.toString(16).padStart(2,'0')}${g.toString(16).padStart(2,'0')}${b.toString(16).padStart(2,'0')}`;
}

// ─── KEYBOARD SHORTCUTS ──────────────────────────────────
document.addEventListener('keydown', ev => {
  const active = document.activeElement;
  const typing = active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.tagName === 'SELECT');

  if (ev.key === 'Escape') {
    if (!document.getElementById('modal-overlay').classList.contains('hidden'))   { closeEditModal(); return; }
    if (!document.getElementById('add-modal-overlay').classList.contains('hidden')) { closeAddModal(); return; }
    const si = document.getElementById('search-input');
    if (si.value) { si.value = ''; clearSearch(); return; }
    deselect();
    return;
  }
  if (ev.key === '/' && !typing) { ev.preventDefault(); document.getElementById('search-input').focus(); return; }
  if (typing) return;
  if (ev.key === 'n' || ev.key === 'N') { showAddModal(); return; }
  if ((ev.key === 'e' || ev.key === 'E') && selectedNode) { showEditModal(selectedNode); return; }
  if ((ev.key === 'Delete' || ev.key === 'Backspace') && selectedNode) { deleteNode(selectedNode.id); return; }
  if (ev.key === 'r' || ev.key === 'R') { resetView(); return; }
  if (ev.key === 'f' || ev.key === 'F') { fitView(true); return; }
  if (ev.key === 'p' || ev.key === 'P') { if (selectedNode) togglePin(selectedNode.id); return; }
});

// ─── UI EVENT BINDINGS ───────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  // Search
  const searchInput = document.getElementById('search-input');
  searchInput.addEventListener('input', ev => doSearch(ev.target.value));
  searchInput.addEventListener('keydown', ev => {
    if (ev.key === 'Escape') {
      searchInput.value = ''; clearSearch(); searchInput.blur();
    } else if (ev.key === 'Enter') {
      ev.preventDefault();
      if (searchMatches.length > 0) {
        // Shift+Enter goes backwards
        navigateSearch(ev.shiftKey ? -1 : 1);
      }
    } else if (ev.key === 'ArrowDown' || ev.key === 'ArrowRight') {
      ev.preventDefault(); navigateSearch(1);
    } else if (ev.key === 'ArrowUp' || ev.key === 'ArrowLeft') {
      ev.preventDefault(); navigateSearch(-1);
    }
  });

  // Top bar buttons
  document.getElementById('btn-add').addEventListener('click', () => showAddModal());
  document.getElementById('btn-reset').addEventListener('click', () => fitView(true));

  // Clear pins
  document.getElementById('clear-pins').addEventListener('click', () => {
    pinnedIds = [];
    localStorage.setItem('docbrain_pinned', '[]');
    updateBars();
  });

  // Node panel buttons
  document.getElementById('np-close').addEventListener('click', deselect);
  document.getElementById('np-edit').addEventListener('click', () => showEditModal(selectedNode));
  document.getElementById('np-pin').addEventListener('click', () => { if (selectedNode) togglePin(selectedNode.id); });
  document.getElementById('np-delete').addEventListener('click', () => { if (selectedNode) deleteNode(selectedNode.id); });
  document.getElementById('np-add-child').addEventListener('click', () => {
    if (!selectedNode) return;
    if (selectedNode.type === 'cluster') showAddModal('subcluster', selectedNode.id, null);
    else if (selectedNode.type === 'subcluster') showAddModal('doc', selectedNode.parentId, selectedNode.id);
  });

  // URL link — track recent
  document.getElementById('np-url-link').addEventListener('click', () => {
    if (selectedNode) addToRecent(selectedNode);
  });

  // Edit modal
  document.getElementById('modal-close').addEventListener('click', closeEditModal);
  document.getElementById('modal-cancel').addEventListener('click', closeEditModal);
  document.getElementById('modal-overlay').addEventListener('click', ev => {
    if (ev.target === document.getElementById('modal-overlay')) closeEditModal();
  });

  // Add modal
  document.getElementById('add-modal-close').addEventListener('click', closeAddModal);
  document.getElementById('add-modal-cancel').addEventListener('click', closeAddModal);
  document.getElementById('add-modal-overlay').addEventListener('click', ev => {
    if (ev.target === document.getElementById('add-modal-overlay')) closeAddModal();
  });

  // Resize
  window.addEventListener('resize', () => {
    if (svgRef) {
      const wrap = document.getElementById('canvas-wrap');
      svgRef.attr('width', wrap.clientWidth).attr('height', wrap.clientHeight);
    }
  });

  init();
});