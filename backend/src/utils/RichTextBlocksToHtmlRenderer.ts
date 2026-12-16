import { getSafeRichTextUrl } from "@kjg/booking-completion/email";
export { getSafeRichTextUrl } from "@kjg/booking-completion/email";

export function updateExistingObjectKeys(
  obj: { [key: string]: any },
  newObj: { [key: string]: any }
) {
  Object.keys(obj).forEach((key) => {
    if (newObj[key]) {
      if (Array.isArray(obj[key]) && Array.isArray(newObj[key])) {
        obj[key] = newObj[key];
      } else if (obj[key] instanceof Date) {
        obj[key] = new Date(newObj[key]);
      } else if (typeof obj[key] === "string") {
        obj[key] = newObj[key].toString();
      } else if (typeof obj[key] === "object" && obj[key] !== null) {
        // if property is object, call the function recursively
        updateExistingObjectKeys(obj[key], newObj[key]);
      } else {
        obj[key] = newObj[key];
      }
    }
  });
}

export function extendExistingObjectKeys(
  obj: { [key: string]: any },
  newObj: { [key: string]: any }
) {
  Object.keys(newObj).forEach((key) => {
    if (obj[key] === undefined) {
      return;
    }
    if (Array.isArray(obj[key]) && Array.isArray(newObj[key])) {
      obj[key] = obj[key].concat(newObj[key]);
    } else if (typeof obj[key] === "string") {
      obj[key] = (obj[key] + " " + newObj[key]).trim();
    } else if (typeof obj[key] === "object" && obj[key] !== null) {
      // if property is object, call the function recursively
      extendExistingObjectKeys(obj[key], newObj[key]);
    } else {
      throw new Error("Unknown key type");
    }
  });
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function getHeadingLevel(level: unknown): number {
  return Number.isInteger(level) && Number(level) >= 1 && Number(level) <= 6
    ? Number(level)
    : 1;
}

interface DefaultClasses {
  heading1?: string;
  heading2?: string;
  heading3?: string;
  heading4?: string;
  heading5?: string;
  heading6?: string;
  paragraph?: string;
  list?: string;
  orderedList?: string;
  orderedListLevels?: string[];
  unorderedList?: string;
  unorderedListLevels?: string[];
  listItem?: string;
  link?: string;
  code?: string;
}

export class RichTextBlocksToHtmlRenderer {
  content: any[];
  defaultClasses: DefaultClasses;

  constructor(
    content: any[],
    defaultClasses: DefaultClasses & { extend?: DefaultClasses } = {}
  ) {
    this.content = content;
    this.defaultClasses = {
      heading1: "text-4xl font-bold mb-4",
      heading2: "text-3xl font-bold mb-3",
      heading3: "text-2xl font-bold mb-2",
      heading4: "text-xl font-bold mb-1",
      heading5: "text-lg font-bold mb-1",
      heading6: "text-base font-bold mb-1",
      paragraph: "mb-4",
      list: "mb-4 ml-4 list-inside",
      orderedList: "",
      orderedListLevels: [
        "list-decimal",
        "list-lower-alpha",
        "list-lower-roman",
      ],
      unorderedList: "",
      unorderedListLevels: ["list-disc", "list-circle", "list-square"],
      listItem: "mb-1",
      link: "text-blue-600 hover:underline",
      code: "bg-gray-100 rounded-sm px-1 font-mono",
    };
    // extend defaultClasses with provided classes (overwrites existing ones)
    updateExistingObjectKeys(this.defaultClasses, defaultClasses);
    // extend defaultClasses with provided classes (adds new ones)
    extendExistingObjectKeys(this.defaultClasses, defaultClasses.extend || {});
  }

  render(): string {
    return this.renderNodes(this.content);
  }

  renderNodes(nodes: any[]): string {
    if (!Array.isArray(nodes)) return "";
    return nodes.map((node) => this.renderNode(node)).join("");
  }

  renderNode(node: any): string {
    if (!node) return "";

    // Handle text nodes with formatting
    if (node.text !== undefined) {
      return this.renderFormattedText(node);
    }

    // Handle structural nodes
    switch (node.type) {
      case "heading":
        const level = getHeadingLevel(node.level);
        const headingClass = this.defaultClasses[`heading${level}`];
        return `<h${level} class="${escapeHtml(headingClass)}">${this.renderNodes(node.children)}</h${level}>`;

      case "paragraph":
        return `<p class="${escapeHtml(this.defaultClasses.paragraph)}">${this.renderNodes(node.children)}</p>`;

      case "list":
        return this.renderList(node);

      case "list-item":
        return `<li class="${escapeHtml(this.defaultClasses.listItem)}">${this.renderNodes(node.children)}</li>`;

      case "link":
      case "button":
        return this.renderLink(node);

      default:
        // For any nested content that might exist
        return node.children ? this.renderNodes(node.children) : "";
    }
  }

  renderLink(node: any): string {
    const content = this.renderNodes(node.children);
    const href = getSafeRichTextUrl(node.url);
    if (!href) return content;
    const classes =
      node.type === "button"
        ? "w-full rounded-sm bg-atlantis px-4 py-2 font-bold text-white hover:bg-surfie-green focus:outline-hidden focus:ring-2 focus:ring-java/50"
        : this.defaultClasses.link;
    const link = `<a href="${escapeHtml(href)}" class="${escapeHtml(classes)}">${content}</a>`;
    return node.type === "button" ? `<div class="mt-6">${link}</div>` : link;
  }

  renderList(node: any): string {
    const tag = node.format === "ordered" ? "ol" : "ul";
    const indentLevel = node.indentLevel || 0;
    const baseClass = this.defaultClasses.list;
    const listClass =
      node.format === "ordered"
        ? this.defaultClasses.orderedList +
          " " +
          this.defaultClasses.orderedListLevels[
            indentLevel % this.defaultClasses.orderedListLevels.length
          ]
        : this.defaultClasses.unorderedList +
          " " +
          this.defaultClasses.unorderedListLevels[
            indentLevel % this.defaultClasses.unorderedListLevels.length
          ];

    const classes = `${baseClass} ${listClass}`.trim();

    return `<${tag} class="${escapeHtml(classes)}">${this.renderNodes(node.children)}</${tag}>`;
  }

  renderFormattedText(node: any): string {
    let content = escapeHtml(String(node.text)).replace(
      /\r\n|\r|\n/g,
      "<br />"
    );

    // Build array of formatting operations
    const formatting = [];

    if (node.code) {
      formatting.push({
        tag: "code",
        class: this.defaultClasses.code,
      });
    }
    if (node.bold) {
      formatting.push({
        tag: "strong",
        class: "font-bold",
      });
    }
    if (node.italic) {
      formatting.push({
        tag: "em",
        class: "italic",
      });
    }
    if (node.underline) {
      formatting.push({
        tag: "span",
        class: "underline",
      });
    }
    if (node.strikethrough) {
      formatting.push({
        tag: "span",
        class: "line-through",
      });
    }

    // Apply all formatting
    formatting.forEach((format) => {
      content = `<${format.tag}${format.class ? ` class="${escapeHtml(format.class)}"` : ""}>${content}</${format.tag}>`;
    });

    return content;
  }
}
