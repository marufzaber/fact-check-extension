// Builds card DOM from view models. Every piece of server or model text goes in
// with textContent, never as HTML. Links are http(s) only and open in a new tab.

const h = (tag, cls, text) => {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text !== undefined && text !== null) el.textContent = text;
  return el;
};

export function renderPreview(card) {
  return h("p", "preview", card.preview);
}

/** "Checking…" card with the live step line and Cancel (#3, #7, #21). */
export function renderChecking(el, card, { step, onCancel, cancelLabel }) {
  el.replaceChildren(renderPreview(card), h("p", "status", card.message), h("p", "step", step ?? ""));
  const btn = h("button", "cancel", cancelLabel);
  btn.type = "button";
  btn.addEventListener("click", onCancel, { once: true });
  el.append(btn);
  el.className = "card checking";
}

export function renderMessage(el, card, { state, message, settingsLink, onSettings }) {
  el.replaceChildren(renderPreview(card), h("p", "status", message));
  if (settingsLink) {
    const a = h("a", "settings-link", "Open Settings");
    a.href = "#";
    a.addEventListener("click", onSettings);
    el.append(a);
  }
  el.className = `card ${state}`;
}

/** A finished card, in SPEC #8 order. */
export function renderResult(el, card, view) {
  const number = new Map(view.sources.map((s, i) => [s.id, i + 1]));

  const verdict = h("p", "verdict");
  verdict.append(h("span", "icon", view.overall.icon), h("span", "label", view.overall.label));
  const parts = [renderPreview(card), verdict, h("p", "confidence", `Confidence: ${view.overall.confidence}`), h("p", "explanation", view.explanation)];

  if (view.claimsLine) parts.push(h("p", "claims-line", view.claimsLine));
  const claims = h("ol", "claims");
  for (const c of view.claims) {
    const li = h("li", "claim");
    const head = h("p", "claim-head");
    const label = c.notCheckableType ? `${c.label} (${c.notCheckableType})` : c.label;
    head.append(h("span", "icon", c.icon), h("span", "label", label), h("span", "confidence", ` · ${c.confidence}`));
    li.append(head, h("p", "summary", c.summary), h("p", "reason", c.reason));
    if (c.sourceIds.length) li.append(h("p", "refs", "Sources: " + c.sourceIds.map((id) => `[${number.get(id)}]`).join(" ")));
    claims.append(li);
  }
  parts.push(h("h2", "section", "Claims"), claims);

  if (view.sources.length) {
    const list = h("ol", "sources");
    for (const s of view.sources) {
      const li = h("li", "source");
      const a = h("a", "source-link", s.title);
      a.href = s.href;
      a.target = "_blank"; // #18
      a.rel = "noopener noreferrer";
      const meta = [s.siteName, s.publishedAt, s.stance].filter(Boolean).join(" · ");
      li.append(a, h("span", "source-meta", meta));
      list.append(li);
    }
    parts.push(h("h2", "section", "Sources"), list);
  }
  el.replaceChildren(...parts);
  el.className = "card done";
}
