import { replaceStringParts } from "./ParameterReplacer";
import {
  escapeHtml,
  RichTextBlocksToHtmlRenderer,
} from "./RichTextBlocksToHtmlRenderer";
import { RichTextBlocksToMarkdownRenderer } from "./RichTextBlocksToMarkdownRenderer";
export { hasRichTextContent } from "@kjg/booking-completion/email";

class RichContent {
  #nodes: any[];

  constructor(nodes: any[]) {
    this.#nodes = nodes;
  }

  static nodes(value: unknown): any[] | undefined {
    return typeof value === "object" && value !== null && #nodes in value
      ? value.#nodes
      : undefined;
  }
}

export type { RichContent };
export type EmailParameters = Record<string, string | RichContent>;
type TemplateParameters = Record<string, string | RichContent | Function>;

export function richContent(nodes: any[]): RichContent {
  return new RichContent(nodes);
}

function renderScalar(value: string | RichContent): string {
  const nodes = RichContent.nodes(value);
  return nodes
    ? new RichTextBlocksToMarkdownRenderer(nodes, { escape: "lacy" }).render()
    : typeof value === "string"
      ? value
      : "";
}

function replaceScalar(input: string, parameters: TemplateParameters): string {
  return replaceStringParts(input, parameters).parts.map(renderScalar).join("");
}

function hasMeaningfulParagraphContent(nodes: any[]): boolean {
  if (!Array.isArray(nodes)) return false;
  return nodes.some((node) => {
    if (!node) return false;
    if (node.text !== undefined) return String(node.text).trim() !== "";
    switch (node.type) {
      case "link":
      case "button":
      case "heading":
      case "list":
      case "list-item":
        return true;
      default:
        return hasMeaningfulParagraphContent(node.children);
    }
  });
}

function splitBlocks(node: any, children: any[]): any[] {
  if (
    !["paragraph", "heading", "link"].includes(node.type) ||
    !children.length
  ) {
    return [{ ...node, children }];
  }
  const result: any[] = [];
  let inline: any[] = [];
  const flush = (): void => {
    if (inline.length) result.push({ ...node, children: inline });
    inline = [];
  };
  for (const child of children) {
    if (["paragraph", "heading", "list", "button"].includes(child.type)) {
      flush();
      result.push(child);
    } else {
      inline.push(child);
    }
  }
  flush();
  return result;
}

function substituteNodes(
  nodes: any[],
  parameters: TemplateParameters
): { blocks: any[]; hasPlaceholder: boolean } {
  if (!Array.isArray(nodes)) return { blocks: [], hasPlaceholder: false };
  let hasPlaceholder = false;
  const blocks = nodes.flatMap((node) => {
    if (!node) return [];
    if (node.text !== undefined) {
      const result: any[] = [];
      let text = "";
      const flush = (): void => {
        if (text) result.push({ ...node, text });
        text = "";
      };
      const replacement = replaceStringParts(node.text, parameters);
      hasPlaceholder ||= replacement.hasPlaceholder;
      for (const part of replacement.parts) {
        const structured = RichContent.nodes(part);
        if (structured) {
          flush();
          result.push(...structured);
        } else if (typeof part === "string") {
          text += part;
        }
      }
      flush();
      return result;
    }
    const replaced = { ...node };
    if (typeof node.url === "string") {
      replaced.url = replaceScalar(node.url, parameters);
    }
    const children = substituteNodes(node.children, parameters);
    hasPlaceholder ||= children.hasPlaceholder;
    if (
      node.type === "paragraph" &&
      children.hasPlaceholder &&
      !hasMeaningfulParagraphContent(children.blocks)
    ) {
      return [];
    }
    return splitBlocks(replaced, children.blocks);
  });
  return { blocks, hasPlaceholder };
}

export function renderRichTextEmail({
  subjectTemplate,
  bodyTemplate,
  parameters,
  bookingUrl,
  buttonLabel,
  css,
}: {
  subjectTemplate: string;
  bodyTemplate: any[];
  parameters: EmailParameters;
  bookingUrl: string;
  buttonLabel: string;
  css: string;
}): { subject: string; html: string; text: string } {
  // replace subject string
  const subject = replaceScalar(subjectTemplate, {
    ...parameters,
    booking_url: bookingUrl,
  });
  const bodyParameters = {
    ...parameters,
    subject,
    booking_url: bookingUrl,
    button: (_match: string, label: string) =>
      richContent([
        {
          type: "button",
          url: bookingUrl,
          children: [{ text: label || buttonLabel }],
        },
      ]),
  };
  // render html
  const { blocks } = substituteNodes(bodyTemplate, bodyParameters);
  const innerHtml = new RichTextBlocksToHtmlRenderer(blocks, {
    extend: {
      heading1: "text-calypso",
      heading2: "text-calypso",
      heading3: "text-calypso",
      heading4: "text-calypso",
      heading5: "text-calypso",
      heading6: "text-calypso",
      list: "marker:text-calypso",
      link: "text-atlantis hover:text-surfie-green",
    },
  }).render();
  const html = `
    <!doctype html>
    <html lang="de">
      <head>
        <meta charset="UTF-8" />
        <!-- disable dark mode: https://stackoverflow.com/a/70579292 -->
        <meta name="color-scheme" content="light" />
        <meta name="supported-color-schemes" content="light" />
        <title>${escapeHtml(subject)}</title>
        <style>${css}</style>
      </head>
      <body class="bg-java my-4 flex min-h-screen flex-col items-center justify-center">
        <div class="mx-auto w-full max-w-3xl text-center">
          <h1 class="text-calypso mx-2 mb-4 text-4xl font-bold">KjG Nikolaus Buchung</h1>
          <div class="mx-2 my-8 space-y-6 rounded-lg bg-white p-6 text-left shadow-md">
            ${innerHtml}
          </div>
        </div>
      </body>
    </html>
  `;
  // render markdown
  const text = new RichTextBlocksToMarkdownRenderer(blocks, {
    escape: "lacy",
  }).render();
  return { subject, html, text };
}
