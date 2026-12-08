type SubstitutedSegment<T> =
  | { kind: "literal"; value: string }
  | {
      kind: "placeholder";
      value: string | T;
      trimBefore: boolean;
      trimAfter: boolean;
    };

const KEY_AND_ARGUMENTS = /(?<key>[\w\-_]+)(?:\((?:'[^']*'(?:,\s*)?)*\))?/
  .source;

export function* substituteString<T>(
  input: string,
  parameters: { [key: string]: T | Function },
  mode: "body" | "scalar"
): Generator<SubstitutedSegment<T>> {
  const keyRegex = new RegExp(
    mode === "body"
      ? `{{(?<before>!)?${KEY_AND_ARGUMENTS}(?<after>!)?}}`
      : `{{${KEY_AND_ARGUMENTS}}}`,
    "g"
  );
  const paramRegex = /'([^']*)'/g;

  let position = 0;
  input = input || "";
  for (const match of input.matchAll(keyRegex)) {
    const placeholder = match[0];
    const { key, before, after } = match.groups;
    yield { kind: "literal", value: input.slice(position, match.index) };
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

    yield {
      kind: "placeholder",
      value: replacement as T | string,
      trimBefore: before === "!",
      trimAfter: after === "!",
    };
    position = match.index + placeholder.length;
  }
  yield { kind: "literal", value: input.slice(position) };
}

export function replaceStringParts<T>(
  input: string,
  parameters: { [key: string]: T | Function }
): { parts: (string | T)[]; hasPlaceholder: boolean } {
  const parts: (string | T)[] = [];
  let hasPlaceholder = false;
  for (const segment of substituteString(input, parameters, "scalar")) {
    parts.push(segment.value);
    hasPlaceholder ||= segment.kind === "placeholder";
  }
  return { parts, hasPlaceholder };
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
