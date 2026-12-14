// wrangler imports .html files as text strings.
declare module "*.html" {
  const content: string;
  export default content;
}
