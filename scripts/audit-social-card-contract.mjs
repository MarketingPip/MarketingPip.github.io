import assert from 'node:assert/strict';

// Crawlers use the absolute metadata URL, not an unrelated local file.
// Admit only this static page's explicit, simple head structure, not arbitrary
// malformed HTML or a general HTML DOM parser. Unsupported markup fails closed.
function headMetadata(source) {
  const token = /[\t\n\f\r ]*(?:<!--|<!doctype[\t\n\f\r ]+html[\t\n\f\r ]*>|<(\/?)([a-z][a-z0-9-]*)(?=[\t\n\f\r />])((?:"[^"]*"|'[^']*'|[^"'<>])*)>)/igy;
  const meta = [];
  let started = false;
  let openedHtml = false;
  while (token.lastIndex < source.length) {
    const match = token.exec(source);
    assert.ok(match, 'unsupported or malformed static head markup');
    if (!match[2]) {
      if (match[0].trimStart().startsWith('<!--')) {
        // HTML's comment-start/start-dash states also close abruptly on
        // > and ->, and the end-bang state closes on --!>. Refuse these
        // malformed first terminators instead of skipping to a later -->.
        const bodyStart = token.lastIndex;
        assert.ok(!/^(?:>|->)/.test(source.slice(bodyStart)), 'malformed static head comment close');
        const end = /-->|--!>/g;
        end.lastIndex = bodyStart;
        const close = end.exec(source);
        assert.ok(close && close[0] === '-->', 'malformed static head comment close');
        token.lastIndex = end.lastIndex;
      }
      continue;
    }
    const name = match[2].toLowerCase();
    const closing = match[1] === '/';
    if (!started) {
      if (name === 'html' && !closing && !openedHtml) { openedHtml = true; continue; }
      assert.ok(openedHtml && name === 'head' && !closing, 'expected explicit static head');
      started = true;
      continue;
    }
    if (closing && name === 'head') return meta;
    assert.ok(!closing && ['meta', 'link', 'title', 'script', 'style'].includes(name), 'unsupported static head tag');
    if (['title', 'script', 'style'].includes(name)) {
      // The browser recognizes the first appropriate raw-text or RCDATA end
      // tag name followed by ASCII whitespace, slash or greater-than. Do not
      // skip an earlier malformed closing token to find a later clean one.
      const end = new RegExp('</' + name + '(?=[\\t\\n\\f\\r />])', 'ig');
      end.lastIndex = token.lastIndex;
      const close = end.exec(source);
      assert.ok(close, 'unclosed static head raw text');
      // HTML script escaped/double-escaped states can treat a matching end
      // name as raw script text. The generated static scripts never require
      // legacy HTML comment markers; refuse them instead of guessing state.
      if (name === 'script') assert.ok(!source.slice(token.lastIndex, close.index).includes('<!--'),
        'unsupported static head script comment marker');
      const clean = /^[\t\n\f\r ]*>/.exec(source.slice(end.lastIndex));
      assert.ok(clean, 'malformed static head raw-text close: ' + name);
      token.lastIndex = end.lastIndex + clean[0].length;
      continue;
    }
    if (name !== 'meta') continue;
    const attrs = new Map();
    const attr = /[\t\n\f\r ]+([^\t\n\f\r "'<>\/=]+)(?:[\t\n\f\r ]*=[\t\n\f\r ]*(?:"([^"]*)"|'([^']*)'|([^\t\n\f\r "'<>\x60=]+)))?/gy;
    const fields = match[3];
    while (attr.lastIndex < fields.length) {
      if (/^[\t\n\f\r ]*\/?[\t\n\f\r ]*$/.test(fields.slice(attr.lastIndex))) break;
      const field = attr.exec(fields);
      assert.ok(field, 'malformed static meta attribute');
      const key = field[1].toLowerCase();
      assert.ok(!attrs.has(key), 'duplicate static meta attribute: ' + key);
      attrs.set(key, field[2] ?? field[3] ?? field[4] ?? null);
    }
    // Identity values on this static site are literal ASCII tokens. Refuse
    // ampersands here rather than decoding character references incompletely:
    // an encoded second identity could otherwise evade the uniqueness check.
    // Descriptive content remains unrestricted (including ordinary entities).
    for (const key of ['property', 'name']) {
      assert.ok(!attrs.get(key)?.includes('&'), 'encoded static meta identity: ' + key);
    }
    meta.push(attrs);
  }
  throw Error('missing explicit static head close');
}
export function validateSocialCard(html, card) {
  const socialTags = headMetadata(html);
  function socialMeta(attribute, name) {
    const tags = socialTags.filter(tag => tag.get(attribute)?.toLowerCase() === name);
    assert.equal(tags.length, 1, 'exactly one ' + name + ' metadata tag required');
    const content = tags[0].get('content');
    assert.ok(typeof content === 'string' && content.length > 0, 'exactly one ' + name + ' content value required');
    return content;
  }
  const expectedCard = 'https://marketingpip.github.io/assets/imgs/social-card.png';
  assert.equal(socialMeta('property', 'og:image'), expectedCard, 'Open Graph image must resolve to the local social card');
  assert.equal(socialMeta('name', 'twitter:image'), expectedCard, 'Twitter image must resolve to the local social card');
  // Verify PNG header dimensions only; this is not a full image decoder.
  assert.ok(card.length >= 33 && card.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
    && card.readUInt32BE(8) === 13 && card.toString('ascii', 12, 16) === 'IHDR', 'valid local PNG IHDR required');
  const width = card.readUInt32BE(16);
  const height = card.readUInt32BE(20);
  assert.ok(width > 0 && height > 0, 'positive social card dimensions required');
  assert.equal(socialMeta('property', 'og:image:width'), String(width), 'Open Graph image width must match PNG IHDR');
  assert.equal(socialMeta('property', 'og:image:height'), String(height), 'Open Graph image height must match PNG IHDR');
}
