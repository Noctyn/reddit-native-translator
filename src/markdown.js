import { stopEvt } from './dom.js';

/* =====================================================================
 * 安全 Markdown → DOM 渲染器（零 innerHTML，完全防 XSS，兼容 Reddit 格式）
 * ===================================================================== */
export function decodeHtmlEntities(str) {
    if (!str || str.indexOf('&') === -1) return str || '';
    return str
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;|&apos;/g, "'")
        .replace(/&#x([0-9a-fA-F]+);/g, (m, hex) => {
            const cp = parseInt(hex, 16);
            return Number.isFinite(cp) ? String.fromCodePoint(cp) : m;
        })
        .replace(/&#(\d+);/g, (m, dec) => {
            const cp = parseInt(dec, 10);
            return Number.isFinite(cp) ? String.fromCodePoint(cp) : m;
        });
}

export function isSafeUrl(url) {
    if (!url || typeof url !== 'string') return false;
    const trimmed = url.trim();
    if (/^\/(?:r|u|user)\//.test(trimmed)) return true;
    try {
        const parsed = new URL(trimmed);
        return parsed.protocol === 'https:' || parsed.protocol === 'http:';
    } catch (_) {
        return false;
    }
}

const TRAIL_PUNCT_RE = /[.,;:!?)\]}>，。；：！？）》】]+$/;

function createLink(href, label) {
    const a = document.createElement('a');
    a.href = href;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.className = 'rt-entity';
    a.textContent = label;
    a.addEventListener('click', stopEvt);
    return a;
}

export function appendInlineMarkdown(parent, text) {
    const tokenRe = /(`[^`]+`)|(\[([^\]]+)\]\(([^)\s]+)\))|(\*\*([^*]+)\*\*|__([^_]+)__)|(\*([^*]+)\*|_([^_]+)_)|(~~([^~]+)~~)|(>!([^!]+)!<)|(https?:\/\/[^\s<>"')]+)|((?<![\w/])\/?[ru]\/[A-Za-z0-9_-]{2,32}\b)/g;
    let lastIndex = 0;
    let match;

    while ((match = tokenRe.exec(text)) !== null) {
        if (match.index > lastIndex) {
            parent.appendChild(document.createTextNode(text.slice(lastIndex, match.index)));
        }

        if (match[1]) {
            const code = document.createElement('code');
            code.className = 'rt-inline-code';
            code.textContent = match[1].slice(1, -1);
            parent.appendChild(code);
        } else if (match[2]) {
            const label = match[3];
            const href = match[4];
            if (isSafeUrl(href)) {
                parent.appendChild(createLink(href, label));
            } else {
                parent.appendChild(document.createTextNode(label));
            }
        } else if (match[5]) {
            const strong = document.createElement('strong');
            appendInlineMarkdown(strong, match[6] || match[7] || '');
            parent.appendChild(strong);
        } else if (match[8]) {
            const em = document.createElement('em');
            appendInlineMarkdown(em, match[9] || match[10] || '');
            parent.appendChild(em);
        } else if (match[11]) {
            const del = document.createElement('del');
            appendInlineMarkdown(del, match[12] || '');
            parent.appendChild(del);
        } else if (match[13]) {
            const spoiler = document.createElement('span');
            spoiler.className = 'rt-spoiler';
            spoiler.title = '点击查看剧透内容';
            spoiler.textContent = match[14] || '';
            spoiler.addEventListener('click', (e) => {
                e.stopPropagation();
                spoiler.classList.toggle('rt-spoiler-revealed');
            });
            parent.appendChild(spoiler);
        } else if (match[15]) {
            let href = match[15];
            let suffix = '';
            const pm = href.match(TRAIL_PUNCT_RE);
            if (pm) {
                suffix = pm[0];
                href = href.slice(0, -suffix.length);
            }
            if (isSafeUrl(href)) parent.appendChild(createLink(href, href));
            else parent.appendChild(document.createTextNode(href));
            if (suffix) parent.appendChild(document.createTextNode(suffix));
        } else if (match[16]) {
            const rawRef = match[16];
            const path = rawRef.startsWith('/') ? rawRef : `/${rawRef}`;
            parent.appendChild(createLink(path, rawRef));
        }

        lastIndex = tokenRe.lastIndex;
    }

    if (lastIndex < text.length) {
        parent.appendChild(document.createTextNode(text.slice(lastIndex)));
    }
}

export function renderMarkdownToFragment(rawMarkdown) {
    const frag = document.createDocumentFragment();
    const text = decodeHtmlEntities(String(rawMarkdown || '')).replace(/\r\n?/g, '\n').trim();
    if (!text) return frag;

    const lines = text.split('\n');
    let i = 0;

    while (i < lines.length) {
        const line = lines[i];

        if (!line.trim()) {
            i++;
            continue;
        }

        // 代码块 ```
        if (line.trim().startsWith('```')) {
            const codeLines = [];
            i++;
            while (i < lines.length && !lines[i].trim().startsWith('```')) {
                codeLines.push(lines[i]);
                i++;
            }
            if (i < lines.length) i++;
            const pre = document.createElement('pre');
            pre.className = 'rt-code-block';
            const code = document.createElement('code');
            code.textContent = codeLines.join('\n');
            pre.appendChild(code);
            frag.appendChild(pre);
            continue;
        }

        // 分割线
        if (/^\s*([-*_])\1{2,}\s*$/.test(line)) {
            const hr = document.createElement('hr');
            hr.className = 'rt-hr';
            frag.appendChild(hr);
            i++;
            continue;
        }

        // 标题
        const headingMatch = line.match(/^(#{1,6})\s+(.+)$/);
        if (headingMatch) {
            const level = Math.min(6, Math.max(3, headingMatch[1].length + 1));
            const heading = document.createElement(`h${level}`);
            heading.className = 'rt-heading';
            appendInlineMarkdown(heading, headingMatch[2]);
            frag.appendChild(heading);
            i++;
            continue;
        }

        // 引用块
        if (/^\s*>\s?/.test(line)) {
            const quoteLines = [];
            while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
                quoteLines.push(lines[i].replace(/^\s*>\s?/, ''));
                i++;
            }
            const bq = document.createElement('blockquote');
            bq.className = 'rt-blockquote';
            bq.appendChild(renderMarkdownToFragment(quoteLines.join('\n')));
            frag.appendChild(bq);
            continue;
        }

        // 无序列表
        if (/^\s*[-*+]\s+/.test(line)) {
            const ul = document.createElement('ul');
            ul.className = 'rt-list';
            while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
                const li = document.createElement('li');
                appendInlineMarkdown(li, lines[i].replace(/^\s*[-*+]\s+/, ''));
                ul.appendChild(li);
                i++;
            }
            frag.appendChild(ul);
            continue;
        }

        // 有序列表
        if (/^\s*\d+\.\s+/.test(line)) {
            const ol = document.createElement('ol');
            ol.className = 'rt-list';
            while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
                const li = document.createElement('li');
                appendInlineMarkdown(li, lines[i].replace(/^\s*\d+\.\s+/, ''));
                ol.appendChild(li);
                i++;
            }
            frag.appendChild(ol);
            continue;
        }

        // 普通段落
        const paraLines = [];
        while (
            i < lines.length &&
            lines[i].trim() &&
            !lines[i].trim().startsWith('```') &&
            !/^\s*>\s?/.test(lines[i]) &&
            !/^\s*[-*+]\s+/.test(lines[i]) &&
            !/^\s*\d+\.\s+/.test(lines[i]) &&
            !/^#{1,6}\s+/.test(lines[i])
        ) {
            paraLines.push(lines[i]);
            i++;
        }
        const p = document.createElement('p');
        p.className = 'rt-paragraph';
        paraLines.forEach((pl, idx) => {
            if (idx > 0) p.appendChild(document.createElement('br'));
            appendInlineMarkdown(p, pl);
        });
        frag.appendChild(p);
    }

    return frag;
}
