const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
const esc = (s) => s.replace(/[&<>"]/g, (c) => ESC[c]);
const INLINE = { b: 'strong', i: 'em', u: 'u', s: 's', sup: 'sup', sub: 'sub' };

// Renders e621 DText to HTML. Links to posts, pools and tag searches get
// data-search so the app can open them in place.
export function dtext(src) {
  if (!src) return '';
  const slots = [];
  const keep = (html) => `\u0001${slots.push(html) - 1}\u0001`;
  let s = src.replace(/\r\n?/g, '\n');

  s = s.replace(/\[code\]([\s\S]*?)\[\/code\]/gi, (_, c) => keep(`<pre>${esc(c)}</pre>`));
  s = s.replace(/`([^`\n]+)`/g, (_, c) => keep(`<code>${esc(c)}</code>`));
  s = s.replace(/\[nodtext\]([\s\S]*?)\[\/nodtext\]/gi, (_, c) => keep(esc(c)));
  s = esc(s);

  const link = (url, text) => {
    const href = url.replace(/&amp;/g, '&');
    const post = href.match(/^(?:https?:\/\/e(?:621|926)\.net)?\/posts\/(\d+)/);
    if (post) return keep(`<a href="#" data-search="id:${post[1]}">${text}</a>`);
    const abs = href.startsWith('/') ? `https://e621.net${href}` : href;
    return keep(`<a href="${esc(abs)}" target="_blank" rel="noopener noreferrer">${text}</a>`);
  };

  s = s.replace(/&quot;([^\n]+?)&quot;:\[([^\]\s]+)\]/g, (_, t, u) => link(u, t));
  s = s.replace(/&quot;([^\n]+?)&quot;:((?:https?:\/\/|\/)[^\s<\]]*[^\s<\].,!?)])/g, (_, t, u) => link(u, t));
  s = s.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, page, label) => keep(
    `<a href="https://e621.net/wiki_pages/show_or_new?title=${encodeURIComponent(page.trim().toLowerCase().replace(/ /g, '_'))}" target="_blank" rel="noopener noreferrer">${label || page}</a>`,
  ));
  s = s.replace(/\{\{([^}]+)\}\}/g, (_, q) => keep(`<a href="#" data-search="${q.trim()}">${q}</a>`));
  s = s.replace(/\b(post|pool|comment|forum|topic|user|set) #(\d+)/gi, (m, kind, id) => {
    kind = kind.toLowerCase();
    if (kind === 'post') return keep(`<a href="#" data-search="id:${id}">${m}</a>`);
    if (kind === 'pool') return keep(`<a href="#" data-search="pool:${id} order:id_asc">${m}</a>`);
    const path = { comment: 'comments', forum: 'forum_posts', topic: 'forum_topics', user: 'users', set: 'post_sets' }[kind];
    return keep(`<a href="https://e621.net/${path}/${id}" target="_blank" rel="noopener noreferrer">${m}</a>`);
  });
  s = s.replace(/https?:\/\/[^\s<\]\u0001]*[^\s<\].,!?)\u0001]/g, (u) => link(u, u));

  s = s.replace(/\[(b|i|u|s|sup|sub)\]/gi, (_, t) => `<${INLINE[t.toLowerCase()]}>`);
  s = s.replace(/\[\/(b|i|u|s|sup|sub)\]/gi, (_, t) => `</${INLINE[t.toLowerCase()]}>`);
  s = s.replace(/\[color(?:=[^\]]*)?\]|\[\/color\]/gi, '');
  s = s.replace(/\[spoiler\]/gi, '<span class="spoiler">').replace(/\[\/spoiler\]/gi, '</span>');
  s = s.replace(/\[quote\]\n?/gi, '<blockquote>').replace(/\n?\[\/quote\]\n?/gi, '</blockquote>');
  s = s.replace(/\[section(?:,expanded)?(?:=([^\]]*))?\]\n?/gi, (_, t) => `<details><summary>${t || '…'}</summary>`);
  s = s.replace(/\n?\[\/section\]\n?/gi, '</details>');
  s = s.replace(/^h([1-6])\.\s*(.*)$\n?/gm, (_, n, t) => `<h${Math.min(6, Number(n) + 2)}>${t}</h${Math.min(6, Number(n) + 2)}>`);
  s = s.replace(/(?:^\*+ .*(?:\n|$))+/gm, (block) => `<ul>${block.trim().split('\n').map((l) => `<li>${l.replace(/^\*+ /, '')}</li>`).join('')}</ul>`);
  s = s.replace(/\n/g, '<br>');
  return s.replace(/\u0001(\d+)\u0001/g, (_, i) => slots[Number(i)]);
}

export function plain(src) {
  return (src || '').replace(/\[\/?[a-z]+(?:=[^\]]*)?\]/gi, '').replace(/&quot;|"/g, '').trim();
}
