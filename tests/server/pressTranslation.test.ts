import { parseHTML } from 'linkedom'
import { describe, expect, it } from 'vitest'
import {
  sanitizeNewsletterIntroHtml,
  sanitizeRichTextHtml,
} from '~~/server/utils/press/pressTranslation'

const sanitizers = [
  ['rich text', sanitizeRichTextHtml],
  ['newsletter intro', sanitizeNewsletterIntroHtml],
] as const

describe.each(sanitizers)('%s sanitizer', (_name, sanitize) => {
  // The server reads one comment; a browser closes it at `--!>` and creates the image.
  it('drops a comment that hides an element from the server', () => {
    expect(sanitize('<p>a</p><!-- x --!><img src=x onerror=alert(1)>-->')).toBe('<p>a</p>')
  })

  it.each([
    ['a plain comment', '<p>a</p><!-- note -->'],
    ['a comment inside an element', '<p>a<!-- x --!><img src=x onerror=alert(1)>--></p>'],
    ['a comment inside an element that is unwrapped', '<p><span>a<!-- x --></span></p>'],
    ['a comment closed at once', '<!--><img src=x onerror=alert(1)>--><p>a</p>'],
    ['a processing instruction', '<p>a</p><?x <img src=x onerror=alert(1)> ?>'],
    ['a CDATA section', '<p>a</p><![CDATA[ x ]]>'],
    ['a second doctype', '<p>a</p><!doctype html>'],
  ])('leaves no markup of %s', (_case, html) => {
    const result = sanitize(html) ?? ''
    expect(result).toContain('a')
    expect(result).not.toMatch(/<[!?]/)

    const { document } = parseHTML(
      `<!doctype html><html><body>${result}</body></html>`
    ) as unknown as {
      document: { querySelectorAll: (selector: string) => ArrayLike<unknown> }
    }
    expect(document.querySelectorAll('img, [onerror]')).toHaveLength(0)
  })

  it('is empty when only a comment was sent', () => {
    expect(sanitize('<!-- <p>a</p> -->')).toBeNull()
  })

  it('keeps allowed markup and escaped text', () => {
    expect(
      sanitize('<p>1 &lt; 2 <strong>b</strong> <a href="https://example.org/">c</a></p>')
    ).toBe('<p>1 &lt; 2 <strong>b</strong> <a href="https://example.org/">c</a></p>')
  })
})
