// Offline 1-Click Outline -> Visual SVG Diagram + Mermaid Source Generator
(function () {
  const BRANCH_COLORS = ["#3b82f6", "#8b5cf6", "#10b981", "#f59e0b", "#ec4899", "#06b6d4"];

  function esc(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function truncate(str, max = 34) {
    const s = String(str || "").trim().replace(/\s+/g, " ");
    return s.length > max ? `${s.slice(0, max - 1)}…` : s;
  }

  function parseOutlineFromEditor(title, editorEl) {
    const rootTitle = truncate(title || "Untitled Page", 32);
    const branches = [];
    let currentBranch = null;

    const children = Array.from(editorEl.children || []);
    for (const el of children) {
      if (el.classList?.contains("wd-diagram-block")) continue;
      const tag = el.tagName?.toUpperCase();
      if (tag === "H1" || tag === "H2" || tag === "H3") {
        const text = truncate(el.textContent || "", 32);
        if (!text) continue;
        currentBranch = { label: text, items: [] };
        branches.push(currentBranch);
      } else if (tag === "UL" || tag === "OL") {
        const lis = Array.from(el.querySelectorAll("li"))
          .map((li) => truncate(li.textContent || "", 36))
          .filter(Boolean)
          .slice(0, 6);
        if (lis.length) {
          if (!currentBranch) {
            currentBranch = { label: "Key Points", items: [] };
            branches.push(currentBranch);
          }
          currentBranch.items.push(...lis);
        }
      }
    }

    if (branches.length === 0) {
      // Fallback: extract paragraphs as nodes
      const paras = Array.from(editorEl.querySelectorAll("p"))
        .map((p) => truncate(p.textContent || "", 34))
        .filter((t) => t.length > 3)
        .slice(0, 5);
      for (const p of paras) {
        branches.push({ label: p, items: [] });
      }
    }

    if (branches.length === 0) {
      branches.push(
        { label: "Concept 1", items: ["Detail A", "Detail B"] },
        { label: "Concept 2", items: ["Next Step"] },
      );
    }

    return { rootTitle, branches: branches.slice(0, 7) };
  }

  function buildMermaidSource(outline) {
    const lines = ["flowchart LR", `  ROOT["${outline.rootTitle.replace(/"/g, "'")}"]`];
    outline.branches.forEach((b, bi) => {
      const bid = `B${bi}`;
      lines.push(`  ROOT --> ${bid}["${b.label.replace(/"/g, "'")}"]`);
      b.items.forEach((item, ii) => {
        const iid = `B${bi}_${ii}`;
        lines.push(`  ${bid} --> ${iid}["${item.replace(/"/g, "'")}"]`);
      });
    });
    return lines.join("\n");
  }

  function buildSvgDiagram(outline) {
    const rowH = 44;
    const branchGap = 18;
    const col1X = 24;
    const col1W = 190;
    const col2X = 264;
    const col2W = 205;
    const col3X = 516;
    const col3W = 225;

    // Layout rows vertically
    let yCursor = 24;
    const laidBranches = outline.branches.map((b, idx) => {
      const color = BRANCH_COLORS[idx % BRANCH_COLORS.length];
      const itemCount = Math.max(1, b.items.length);
      const blockH = itemCount * rowH;
      const centerY = yCursor + blockH / 2;
      const items = b.items.map((text, ii) => ({
        text,
        y: yCursor + ii * rowH + rowH / 2,
      }));
      const result = { label: b.label, color, centerY, items };
      yCursor += blockH + branchGap;
      return result;
    });

    const totalH = Math.max(160, yCursor + 12);
    const hasCol3 = laidBranches.some((b) => b.items.length > 0);
    const totalW = hasCol3 ? col3X + col3W + 24 : col2X + col2W + 24;
    const rootY = totalH / 2;

    const paths = [];
    const nodes = [];

    // Root node
    nodes.push(`
      <rect x="${col1X}" y="${rootY - 22}" width="${col1W}" height="44" rx="11" fill="#1e293b" stroke="#3b82f6" stroke-width="2" />
      <text x="${col1X + col1W / 2}" y="${rootY + 5}" text-anchor="middle" fill="#f8fafc" font-family="-apple-system,sans-serif" font-size="13" font-weight="700">${esc(outline.rootTitle)}</text>
    `);

    for (const b of laidBranches) {
      const x1 = col1X + col1W;
      const y1 = rootY;
      const x2 = col2X;
      const y2 = b.centerY;
      const mx = (x1 + x2) / 2;
      paths.push(
        `<path d="M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}" fill="none" stroke="${b.color}" stroke-width="2" opacity="0.85" />`,
      );

      nodes.push(`
        <rect x="${col2X}" y="${b.centerY - 18}" width="${col2W}" height="36" rx="9" fill="#0f172a" stroke="${b.color}" stroke-width="1.8" />
        <circle cx="${col2X + 14}" cy="${b.centerY}" r="4" fill="${b.color}" />
        <text x="${col2X + 26}" y="${b.centerY + 4}" fill="#f1f5f9" font-family="-apple-system,sans-serif" font-size="12" font-weight="600">${esc(b.label)}</text>
      `);

      for (const item of b.items) {
        const ix1 = col2X + col2W;
        const iy1 = b.centerY;
        const ix2 = col3X;
        const iy2 = item.y;
        const imx = (ix1 + ix2) / 2;
        paths.push(
          `<path d="M ${ix1} ${iy1} C ${imx} ${iy1}, ${imx} ${iy2}, ${ix2} ${iy2}" fill="none" stroke="${b.color}" stroke-width="1.4" opacity="0.55" />`,
        );
        nodes.push(`
          <rect x="${col3X}" y="${item.y - 15}" width="${col3W}" height="30" rx="7" fill="#131929" stroke="rgba(148,163,184,0.35)" stroke-width="1" />
          <text x="${col3X + 12}" y="${item.y + 4}" fill="#cbd5e1" font-family="-apple-system,sans-serif" font-size="11.5">${esc(item.text)}</text>
        `);
      }
    }

    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalW} ${totalH}" width="${totalW}" height="${totalH}">${paths.join("")}${nodes.join("")}</svg>`;
  }

  function generateDiagramBlockHtml(title, editorEl) {
    const outline = parseOutlineFromEditor(title, editorEl);
    const mermaid = buildMermaidSource(outline);
    const svg = buildSvgDiagram(outline);
    return `<div class="wd-diagram-block" contenteditable="false" data-mermaid="${esc(mermaid)}"><div class="wd-diagram-header"><span>🗺️ Outline Diagram (Auto-generated)</span><span class="wd-diagram-tag">Mermaid-compatible SVG</span></div><div class="wd-diagram-svg">${svg}</div></div><p></p>`;
  }

  window.WeDocDiagram = {
    parseOutlineFromEditor,
    buildMermaidSource,
    buildSvgDiagram,
    generateDiagramBlockHtml,
  };
})();
