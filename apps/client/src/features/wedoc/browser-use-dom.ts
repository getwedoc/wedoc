/**
 * WeDoc Browser-Use DOM Engine (inspired by browser-use's DOM indexing & human-like execution).
 *
 * Runs directly inside the live Electron Chromium <webview> so WeDoc AI can see,
 * understand, click, type, scroll, navigate, and extract content from ANY JS-rendered
 * website just like a human — while the user watches live in the Benji Browser Panel.
 */

export interface IndexedDomElement {
  index: number;
  tag: string;
  type?: string;
  role?: string;
  text: string;
  placeholder?: string;
  href?: string;
  value?: string;
  inViewport: boolean;
}

export interface LiveDomSnapshot {
  url: string;
  title: string;
  scrollY: number;
  scrollHeight: number;
  viewportHeight: number;
  scrollPercent: number;
  visibleText: string;
  elements: IndexedDomElement[];
  hasChallengeNotice?: boolean;
}

export function buildDomSnapshotScript(showOverlays = true): string {
  return `(() => {
    const SHOW_OVERLAYS = ${JSON.stringify(Boolean(showOverlays))};
    const OVERLAY_ID = '__wedoc_bu_overlay_root__';

    // Remove previous badges (keep cursor alive if present)
    const oldRoot = document.getElementById(OVERLAY_ID);
    if (oldRoot) oldRoot.remove();

    const vw = window.innerWidth || document.documentElement.clientWidth || 1024;
    const vh = window.innerHeight || document.documentElement.clientHeight || 768;

    const isVisible = (el) => {
      if (!el || el.nodeType !== 1) return false;
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || parseFloat(style.opacity || '1') < 0.05) {
        return false;
      }
      const rect = el.getBoundingClientRect();
      if (rect.width < 6 || rect.height < 6) return false;
      return true;
    };

    const isInteractive = (el) => {
      const tag = el.tagName.toLowerCase();
      if (['a', 'button', 'input', 'textarea', 'select', 'summary'].includes(tag)) {
        if (tag === 'input' && (el.type === 'hidden' || el.disabled)) return false;
        if (el.disabled) return false;
        return true;
      }
      const role = (el.getAttribute('role') || '').toLowerCase();
      if (['button', 'link', 'tab', 'textbox', 'searchbox', 'menuitem', 'checkbox', 'radio', 'option', 'combobox'].includes(role)) {
        return true;
      }
      if (el.isContentEditable || el.getAttribute('contenteditable') === 'true') return true;
      if (el.hasAttribute('onclick')) return true;
      return false;
    };

    // Clear old indices
    document.querySelectorAll('[data-wedoc-idx]').forEach((el) => el.removeAttribute('data-wedoc-idx'));

    const candidates = Array.from(
      document.querySelectorAll(
        'a[href], button, input, textarea, select, summary, [role="button"], [role="link"], [role="tab"], [role="textbox"], [role="searchbox"], [role="menuitem"], [role="combobox"], [contenteditable="true"], [onclick]'
      )
    );

    const elements = [];
    const seenRects = [];
    let overlayRoot = null;

    if (SHOW_OVERLAYS) {
      overlayRoot = document.createElement('div');
      overlayRoot.id = OVERLAY_ID;
      overlayRoot.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483645;';
      document.documentElement.appendChild(overlayRoot);
    }

    const palette = ['#0284c7', '#7c3aed', '#db2777', '#059669', '#ea580c', '#2563eb'];

    for (const el of candidates) {
      if (elements.length >= 65) break;
      if (!isVisible(el) || !isInteractive(el)) continue;

      const rect = el.getBoundingClientRect();
      const inViewport = rect.bottom > 0 && rect.top < vh && rect.right > 0 && rect.left < vw;
      // Prioritize elements inside or just below viewport
      if (rect.top < -200 || rect.top > vh + 500) continue;

      // Deduplicate nested overlapping elements at same position
      const dup = seenRects.some(
        (r) =>
          Math.abs(r.left - rect.left) < 6 &&
          Math.abs(r.top - rect.top) < 6 &&
          Math.abs(r.width - rect.width) < 12 &&
          Math.abs(r.height - rect.height) < 12
      );
      if (dup) continue;

      const tag = el.tagName.toLowerCase();
      const text = (
        el.innerText ||
        el.getAttribute('aria-label') ||
        el.getAttribute('title') ||
        el.getAttribute('placeholder') ||
        el.getAttribute('alt') ||
        (tag === 'input' ? el.value : '') ||
        ''
      )
        .replace(/\\s+/g, ' ')
        .trim()
        .slice(0, 90);

      if (!text && !['input', 'textarea', 'select'].includes(tag)) continue;

      seenRects.push(rect);
      const index = elements.length + 1;
      el.setAttribute('data-wedoc-idx', String(index));

      elements.push({
        index,
        tag,
        type: el.getAttribute('type') || undefined,
        role: el.getAttribute('role') || undefined,
        text,
        placeholder: el.getAttribute('placeholder') || undefined,
        href: tag === 'a' ? (el.href || '').slice(0, 220) : undefined,
        value: ['input', 'textarea', 'select'].includes(tag)
          ? String(el.value || '').slice(0, 80)
          : undefined,
        inViewport,
      });

      if (SHOW_OVERLAYS && overlayRoot && inViewport) {
        const color = palette[(index - 1) % palette.length];
        const badge = document.createElement('div');
        badge.textContent = String(index);
        badge.style.cssText = [
          'position:fixed',
          'left:' + Math.max(2, Math.min(vw - 24, Math.round(rect.left - 4))) + 'px',
          'top:' + Math.max(2, Math.min(vh - 18, Math.round(rect.top - 8))) + 'px',
          'background:' + color,
          'color:#ffffff',
          'font:700 10px/1 -apple-system,BlinkMacSystemFont,Inter,sans-serif',
          'padding:2px 5px',
          'border-radius:999px',
          'box-shadow:0 2px 6px rgba(0,0,0,0.35),0 0 0 1px rgba(255,255,255,0.85)',
          'pointer-events:none',
        ].join(';');
        overlayRoot.appendChild(badge);
      }
    }

    // Collect clean visible text
    const mainNode =
      document.querySelector('main') ||
      document.querySelector('article') ||
      document.body;
    const rawVisibleText = (mainNode?.innerText || document.body?.innerText || '')
      .replace(/\\n{3,}/g, '\\n\\n')
      .trim()
      .slice(0, 6000);

    const lowerBody = rawVisibleText.toLowerCase();
    const hasChallengeNotice =
      lowerBody.includes('verify you are human') ||
      lowerBody.includes('i am not a robot') ||
      Boolean(document.querySelector('iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="turnstile"]'));

    const scrollY = Math.round(window.scrollY || document.documentElement.scrollTop || 0);
    const scrollHeight = Math.max(vh, document.documentElement.scrollHeight || document.body?.scrollHeight || vh);
    const scrollPercent = Math.min(100, Math.round(((scrollY + vh) / scrollHeight) * 100));

    return {
      url: window.location.href,
      title: document.title || window.location.hostname,
      scrollY,
      scrollHeight,
      viewportHeight: vh,
      scrollPercent,
      visibleText: rawVisibleText,
      elements,
      hasChallengeNotice,
    };
  })()`;
}

export function clickElementScript(index: number): string {
  return `(async () => {
    const el = document.querySelector('[data-wedoc-idx="' + ${Number(index)} + '"]');
    if (!el) return { ok: false, error: 'Element [' + ${Number(index)} + '] not found on page. Call browser_inspect first.' };

    el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
    await new Promise((r) => setTimeout(r, 160));

    const rect = el.getBoundingClientRect();
    const cx = Math.round(rect.left + rect.width / 2);
    const cy = Math.round(rect.top + rect.height / 2);

    // Animated Benji glowing AI cursor + click ripple
    let cursor = document.getElementById('__wedoc_bu_cursor__');
    if (!cursor) {
      cursor = document.createElement('div');
      cursor.id = '__wedoc_bu_cursor__';
      cursor.style.cssText = 'position:fixed;width:16px;height:16px;border-radius:999px;background:radial-gradient(circle,#ffffff 0%,#8b5cf6 45%,#06b6d4 100%);box-shadow:0 0 16px rgba(139,92,246,0.9),0 0 0 2px #ffffff;pointer-events:none;z-index:2147483647;transform:translate(-50%,-50%);transition:left 0.24s cubic-bezier(0.22,1,0.36,1),top 0.24s cubic-bezier(0.22,1,0.36,1);left:' + cx + 'px;top:' + cy + 'px;';
      document.documentElement.appendChild(cursor);
    } else {
      cursor.style.left = cx + 'px';
      cursor.style.top = cy + 'px';
    }
    await new Promise((r) => setTimeout(r, 240));

    const ripple = document.createElement('div');
    ripple.style.cssText = 'position:fixed;left:' + cx + 'px;top:' + cy + 'px;width:12px;height:12px;border-radius:999px;border:2px solid #8b5cf6;transform:translate(-50%,-50%) scale(1);opacity:0.95;pointer-events:none;z-index:2147483646;transition:transform 0.35s ease-out,opacity 0.35s ease-out;';
    document.documentElement.appendChild(ripple);
    requestAnimationFrame(() => {
      ripple.style.transform = 'translate(-50%,-50%) scale(3.4)';
      ripple.style.opacity = '0';
    });
    setTimeout(() => ripple.remove(), 380);

    // Keep target="_blank" links inside the same live browser panel
    const anchor = el.closest ? el.closest('a[target="_blank"]') : null;
    if (anchor) anchor.setAttribute('target', '_self');
    if (el.getAttribute && el.getAttribute('target') === '_blank') {
      el.setAttribute('target', '_self');
    }

    const label = (el.innerText || el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.tagName).replace(/\\s+/g, ' ').trim().slice(0, 80);
    const href = el.href || (anchor && anchor.href) || '';

    el.focus?.();
    el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: cx, clientY: cy }));
    el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, clientX: cx, clientY: cy }));
    el.click();

    return { ok: true, clickedIndex: ${Number(index)}, label, href };
  })()`;
}

export function typeElementScript(index: number, text: string, pressEnter = false): string {
  return `(async () => {
    const el = document.querySelector('[data-wedoc-idx="' + ${Number(index)} + '"]');
    if (!el) return { ok: false, error: 'Element [' + ${Number(index)} + '] not found on page.' };

    el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
    await new Promise((r) => setTimeout(r, 140));

    const rect = el.getBoundingClientRect();
    const cx = Math.round(rect.left + rect.width / 2);
    const cy = Math.round(rect.top + rect.height / 2);

    let cursor = document.getElementById('__wedoc_bu_cursor__');
    if (!cursor) {
      cursor = document.createElement('div');
      cursor.id = '__wedoc_bu_cursor__';
      cursor.style.cssText = 'position:fixed;width:16px;height:16px;border-radius:999px;background:radial-gradient(circle,#ffffff 0%,#8b5cf6 45%,#06b6d4 100%);box-shadow:0 0 16px rgba(139,92,246,0.9),0 0 0 2px #ffffff;pointer-events:none;z-index:2147483647;transform:translate(-50%,-50%);transition:left 0.24s cubic-bezier(0.22,1,0.36,1),top 0.24s cubic-bezier(0.22,1,0.36,1);left:' + cx + 'px;top:' + cy + 'px;';
      document.documentElement.appendChild(cursor);
    } else {
      cursor.style.left = cx + 'px';
      cursor.style.top = cy + 'px';
    }
    await new Promise((r) => setTimeout(r, 200));

    el.focus();
    el.click();

    const value = ${JSON.stringify(String(text || ""))};
    const tag = el.tagName.toLowerCase();

    if (tag === 'input' || tag === 'textarea') {
      const proto = tag === 'textarea' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      if (setter) setter.call(el, value);
      else el.value = value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    } else if (el.isContentEditable || el.getAttribute('contenteditable') === 'true') {
      el.textContent = value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    } else {
      return { ok: false, error: 'Element [' + ${Number(index)} + '] is not a text input.' };
    }

    const shouldEnter = ${JSON.stringify(Boolean(pressEnter))};
    if (shouldEnter) {
      await new Promise((r) => setTimeout(r, 120));
      el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
      el.dispatchEvent(new KeyboardEvent('keypress', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
      el.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
      const form = el.closest ? el.closest('form') : null;
      if (form) {
        if (typeof form.requestSubmit === 'function') {
          try { form.requestSubmit(); } catch { form.submit(); }
        } else {
          form.submit();
        }
      }
    }

    return { ok: true, typedIndex: ${Number(index)}, text: value, submitted: shouldEnter };
  })()`;
}

export function scrollPageScript(direction: "down" | "up", pages = 0.8): string {
  const dir = direction === "up" ? -1 : 1;
  const mul = Math.max(0.25, Math.min(3, Number(pages) || 0.8));
  return `(async () => {
    const vh = window.innerHeight || 768;
    const delta = Math.round(vh * ${mul} * ${dir});
    window.scrollBy({ top: delta, behavior: 'smooth' });
    await new Promise((r) => setTimeout(r, 340));
    const scrollY = Math.round(window.scrollY || 0);
    const scrollHeight = Math.max(vh, document.documentElement.scrollHeight || vh);
    const scrollPercent = Math.min(100, Math.round(((scrollY + vh) / scrollHeight) * 100));
    return { ok: true, direction: ${JSON.stringify(direction)}, scrollY, scrollPercent };
  })()`;
}

export function pressKeyScript(key: string): string {
  return `(async () => {
    const target = document.activeElement || document.body;
    const k = ${JSON.stringify(String(key || "Enter"))};
    target.dispatchEvent(new KeyboardEvent('keydown', { key: k, code: k, bubbles: true, cancelable: true }));
    target.dispatchEvent(new KeyboardEvent('keyup', { key: k, code: k, bubbles: true }));
    if (k === 'Enter' && target && target.closest) {
      const form = target.closest('form');
      if (form) {
        try { form.requestSubmit ? form.requestSubmit() : form.submit(); } catch {}
      }
    }
    return { ok: true, key: k };
  })()`;
}

export function extractPageScript(): string {
  return `(() => {
    const main =
      document.querySelector('article') ||
      document.querySelector('main') ||
      document.body;
    const clone = main ? main.cloneNode(true) : document.body.cloneNode(true);
    clone.querySelectorAll('script, style, noscript, svg, nav, footer, #__wedoc_bu_overlay_root__, #__wedoc_bu_cursor__').forEach((n) => n.remove());

    const text = (clone.innerText || '')
      .replace(/\\n{3,}/g, '\\n\\n')
      .trim()
      .slice(0, 14000);

    const links = Array.from(document.querySelectorAll('a[href]'))
      .map((a) => ({
        text: (a.innerText || a.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim().slice(0, 90),
        url: a.href,
      }))
      .filter((l) => l.text.length >= 3 && /^https?:\\/\\//i.test(l.url))
      .slice(0, 20);

    return {
      ok: true,
      url: window.location.href,
      title: document.title || window.location.hostname,
      content: text,
      excerpt: text.slice(0, 480),
      links,
    };
  })()`;
}

export function clearOverlaysScript(): string {
  return `(() => {
    document.getElementById('__wedoc_bu_overlay_root__')?.remove();
    document.getElementById('__wedoc_bu_cursor__')?.remove();
    return true;
  })()`;
}
