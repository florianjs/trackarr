/** Whether editor HTML holds visible text: an emptied editor still saves `<p></p>`. */
export function hasRichText(html: string | null | undefined): boolean {
  return !!html?.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim();
}
