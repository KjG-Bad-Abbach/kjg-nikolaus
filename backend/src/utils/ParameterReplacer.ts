export function replaceStringParts<T>(
  input: string,
  parameters: { [key: string]: T | Function }
): { parts: (string | T)[]; hasPlaceholder: boolean } {
  const keyRegex =
    /{{(?<key>[\w\-_]+)(?:\((?:'(?<param>[^']*)'(?:,\s*)?)*\))?}}/g;
  const paramRegex = /'([^']*)'/g;

  const parts: (string | T)[] = [];
  let position = 0;
  input = input || "";
  for (const match of input.matchAll(keyRegex)) {
    const placeholder = match[0];
    const key = match.groups.key;
    parts.push(input.slice(position, match.index));
    let replacement =
      (Object.keys(parameters).includes(key) ? parameters[key] : "") || "";

    if (typeof replacement === "function") {
      const params = [];
      for (const match of placeholder.matchAll(paramRegex)) {
        params.push(match[1]);
      }
      replacement = (replacement as (...args: string[]) => T)(
        placeholder,
        ...params
      );
    }

    parts.push(replacement as T | string);
    position = match.index + placeholder.length;
  }
  parts.push(input.slice(position));

  return { parts, hasPlaceholder: position > 0 };
}

function replaceInString(
  input: string,
  parameters: { [key: string]: string | Function }
): string {
  return replaceStringParts(input, parameters).parts.map(String).join("");
}

function replaceInAny(
  input: any,
  parameters: { [key: string]: string | Function }
): any {
  if (input === null || input === undefined) {
    return input;
  } else if (Array.isArray(input)) {
    return input.map((x) => replaceInAny(x, parameters));
  } else if (
    input instanceof Date ||
    typeof input === "boolean" ||
    typeof input === "number" ||
    typeof input === "bigint" ||
    typeof input === "function" ||
    typeof input === "symbol"
  ) {
    return input;
  } else if (typeof input === "object" && input !== null) {
    return Object.keys(input).reduce((acc, key) => {
      acc[key] = replaceInAny(input[key], parameters);
      return acc;
    }, {});
  }
  return replaceInString(`${input}`, parameters);
}

export function ParameterReplacer(
  input: any,
  parameters: { [key: string]: string | Function }
): any {
  return replaceInAny(input, parameters);
}
