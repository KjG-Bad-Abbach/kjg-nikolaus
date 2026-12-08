# Optional content in email templates

## Rationale

An optional hint should leave neither a label nor a blank paragraph when absent.

## Concept overview / diagram

Template blocks + booking parameters → substitute placeholders → render the same blocks as HTML and plain text.

## Implementation phases

### Phase 1: Remove empty placeholder paragraphs

Goal: Omit unused paragraphs before rendering either body.

#### Acceptance criteria (AC)

- [x] Remove a paragraph if its text contained valid placeholder syntax and substitution leaves only whitespace, including unbound names and empty structured values; malformed syntax stays literal.
- [x] Preserve authored blank paragraphs without placeholders, nonblank text, links, buttons and other meaningful structured content.

### Phase 2: Trim whitespace on request

Goal: Let authors control spacing around empty replacements in body text.

| Syntax | Whitespace removed |
| --- | --- |
| `{{!hint}}` | Before |
| `{{hint!}}` | After |
| `{{!hint!}}` | Both sides |

#### Acceptance criteria (AC)

- [x] For an empty or whitespace-only replacement, discard the replacement and the indicated adjacent whitespace, including tabs and newlines across adjacent formatted text nodes in the paragraph.
- [x] Stop at meaningful content or a paragraph boundary; preserve spacing around nonblank replacements and retain ordinary inline spacing without modifiers.
- [x] Accept quoted arguments, e.g. `{{button('Open')!}}`, and document the syntax in the template author guide.

### Phase 3: Include a labeled hint in confirmations

Goal: Let the confirmation template supply its own label using `{{additional_hint('Zusätzlicher Hinweis:')}}`.

#### Acceptance criteria (AC)

- [x] Join a nonblank label and hint with one space, trimming whitespace at the join and retaining internal line breaks and normal escaping; an empty label gives the hint alone, and a blank hint emits neither label nor value.
- [x] Preserve the bare hint and existing button behavior; allow the labeled body placeholder to use Phase 2 modifiers.
- [x] Include the labeled placeholder in its own paragraph in the German default confirmation body and author guide without replacing populated saved templates.
- [x] Preview and delivery using the default agree in both formats with and without a hint.

## Out of Scope

No changes to subjects, URL substitution, non-email Config text or storage.

## Technical details

### Sibling map

Verification and confirmation use `RichTextEmail.ts`; apply body spacing rules once there for both output formats and for preview and delivery.
Reuse `ParameterReplacer.ts`’s grammar and distinguish matched placeholders from literal text during body substitution; enable modifiers only in body text.
Keep the labeled hint confirmation-specific like its bare value; unlike the shared body button it supplies plain text, not a link.

## Notes / risks / open questions

Keep replacement data literal: do not parse a recipient’s hint as another template.

## Test changes

Renderer and confirmation-pipeline tests cover paragraph omission, directional trimming, preservation of adjacent nonblank values, and default labeled hints in preview and delivery.
No tests deleted or merged.
