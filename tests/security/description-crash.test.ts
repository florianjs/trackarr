import { marked } from 'marked';
import { expect, it } from 'vitest';
import { orPlainText } from '../../shared/utils/bbcode';

const render = (text: string) => marked.parse(text, { async: false });

it('shows a description the parser cannot handle as written', () => {
  const hostile = '>'.repeat(50_000);
  expect(() => render(hostile)).toThrow(RangeError);
  expect(orPlainText(`${hostile}\n<b>`, render)).toBe(`<p>${'&gt;'.repeat(50_000)}<br>&lt;b&gt;</p>`);
  expect(orPlainText('**ok**', render)).toBe('<p><strong>ok</strong></p>\n');
});
