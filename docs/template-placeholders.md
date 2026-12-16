# Template placeholders

Edit email subjects and rich-text bodies in **Strapi Content Manager → Config**.
Both email types use the same placeholder syntax, but confirmation emails have more booking details available.
The [localized defaults](../backend/src/locales/de.json) provide the initial templates.

## Availability depends on the email and field

Use the names exactly as shown, including double braces and lowercase spelling.

| Placeholder                                                   | Verification  | Confirmation  | Value                                                                       |
| ------------------------------------------------------------- | ------------- | ------------- | --------------------------------------------------------------------------- |
| `{{first_name}}`, `{{last_name}}`                             | Subject, Body | Subject, Body | Contact person's name                                                       |
| `{{email}}`, `{{phone_number}}`                               | Subject, Body | Subject, Body | Contact details                                                             |
| `{{booking_url}}`                                             | Subject, Body | Subject, Body | Recipient's personal booking URL                                            |
| `{{subject}}`                                                 | Body          | Body          | Rendered email subject                                                      |
| `{{button('View booking')}}`                                  | Body          | Body          | Labeled link to the personal booking URL                                    |
| `{{street}}`, `{{house_number}}`, `{{zip_code}}`, `{{place}}` | -             | Subject, Body | Booking address                                                             |
| `{{present_location}}`                                        | -             | Subject, Body | Location of the gifts                                                       |
| `{{assigned_time_slot}}`                                      | -             | Subject, Body | Effective appointment: explicit timestamp or assigned slot start           |
| `{{assigned_time_slot_original}}`                             | -             | Subject, Body | Original slot start; empty for a direct visit                               |
| `{{assigned_time_slot_overwrite}}`                            | -             | Subject, Body | Formatted appointment override; empty when unset                            |
| `{{children_count}}`                                          | -             | Subject, Body | Number of children                                                          |
| `{{children_names}}`                                          | -             | Subject, Body | Comma-separated child names                                                 |
| `{{children_list}}`                                           | -             | Subject, Body | Generated list of child names                                               |
| `{{additional_hint}}`                                         | -             | Subject, Body | Confirmation's additional hint text                                         |
| `{{additional_hint('Zusätzlicher Hinweis:')}}`                | -             | Body          | Additional hint with an optional label                                      |
| `{{booking_status}}`                                          | -             | Subject, Body | Completion status based on required booking information                     |
| `{{missing_info_warning}}`                                    | -             | Subject, Body | General warning when required information is missing; otherwise empty       |
| `{{route_planning_deadline}}`, `{{final_deadline}}`           | -             | Subject, Body | Formatted Config deadlines                                                  |
| `{{booking_summary}}`                                         | -             | Subject, Body | Contact, address, gifts location, appointment, children and notes           |
| `{{warnings_list}}`                                           | -             | Subject, Body | Missing-information warnings, or a message that all information is complete |
| `{{todo_list}}`                                               | -             | Subject, Body | Required actions, or a message that none remain                             |

Confirmation slot times, appointment overrides and deadlines use `Config.time_zone`, selected in **Strapi Content Manager → Config**.
Its default is `Europe/Berlin`; available identifiers come from the native [Config schema](../backend/src/api/config/content-types/config/schema.json).
Changing this setting changes email formatting, not stored appointment/deadline instants or browser-local page dates and inputs.
Refresh configuration and preview after a change before sending.
An override is a nullable timestamp, not template text; for a direct visit, it is the appointment even when there is no slot.
When populated, `{{assigned_time_slot}}` and `{{assigned_time_slot_overwrite}}` show the same full German weekday, zero-padded date including year, and 24-hour time.
Clearing it with `null` empties the override-only placeholder and restores the original slot time for `{{assigned_time_slot}}` if there is one.
`{{assigned_time_slot_original}}` retains the slot's existing format when a slot is assigned.
Malformed saved overrides stop preview and delivery with a repair message.
Warnings and actions check contact details, address, children and their details, slot preferences, and the location of gifts.

## Confirmation times describe approximate arrival

Use `{{assigned_time_slot}}` for the planned arrival, not a guaranteed appointment or a visit duration.
The default confirmation explains that arrival is approximate and may differ from the planned time.
The original-slot and override-only placeholders keep the meanings above; neither adds a visit duration.

Before release, review the saved confirmation subject and body in **Strapi Content Manager → Config**.
Populated templates, including previously saved defaults, are preserved during provisioning and startup; updated defaults apply only to missing or empty fields.
Update authored wording manually if it promises a fixed arrival time or gives a visit duration.
Preview both HTML and plain text for slot-based and direct visits in the configured email timezone before sending.

## Bodies preserve generated formatting

In bodies, generated lists, summaries, warnings and buttons become HTML formatting and corresponding plain-text/Markdown content.
They are not raw HTML snippets to paste into Config.
In subjects, generated rich content becomes plain-text/Markdown; prefer simple values there.
`{{subject}}` and `{{button('Label')}}` are available only in bodies.

Use single quotes around a button label, with no apostrophe inside the label.
`{{button}}` or `{{button('')}}` uses the email type's default button label.
In HTML, a button is a styled link; in plain text, it is a Markdown link to the same booking URL.

### Verification example

Subject:

```text
Complete your booking, {{first_name}}
```

Body paragraphs:

```text
Hello {{first_name}} {{last_name}},
{{button('Complete booking')}}
```

### Confirmation example

Subject:

```text
Your visit's approximate planned arrival: {{assigned_time_slot}}
```

Body paragraphs:

```text
Hello {{first_name}} {{last_name}},
Approximate planned arrival: {{assigned_time_slot}}
This is not a fixed appointment; actual arrival may differ.
{{additional_hint('Zusätzlicher Hinweis:')}}
{{todo_list}}
{{button('View booking')}}
```

## Empty placeholder paragraphs disappear from both body formats

The German confirmation default puts `{{additional_hint('Zusätzlicher Hinweis:')}}` in its own paragraph.
Populated saved confirmation templates are unchanged.
To opt in, add that placeholder in its own paragraph in your saved confirmation body.
The label syntax works only in confirmation body text, not in subjects or link URLs.
Use single quotes around the label, with no apostrophe inside it.
A nonblank label and hint are joined by one space, with any whitespace at the join removed and internal line breaks preserved.
An empty label shows only the hint, and a missing or blank hint shows neither the label nor the hint.
Use `{{additional_hint}}` for the hint without a label.

Put any optional placeholder in its own paragraph if you want the paragraph to disappear when the value is missing.
The email omits a paragraph only if it contained a recognized placeholder and nothing but whitespace remains after substitution.
Blank paragraphs without placeholders stay, as do paragraphs with text, links, buttons, or other meaningful content.

## Body placeholders can trim spaces when their value is empty

Put `!` just inside the braces to remove whitespace on that side when the value is empty or contains only whitespace:

| Body syntax             | Whitespace removed |
| ----------------------- | ------------------ |
| `{{!additional_hint}}`  | Before             |
| `{{additional_hint!}}`  | After              |
| `{{!additional_hint!}}` | Both sides         |

For example, `Hello {{first_name!}} again` becomes `Hello again` when the name is missing.
Trimming also removes tabs and line breaks across adjacent formatted text in the same paragraph.
It stops at other content, such as a link, or at a paragraph break.
If the value is not blank, the modifier leaves its spacing unchanged.
You can also use modifiers with a labeled hint, for example `{{!additional_hint('Note:')!}}`.
For example, `{{button('Open')!}}` still shows the button and preserves the spaces after it.
Do not use these modifiers in subjects or link URLs.

## Other Config text is not an email template

`introduction_text` displays rich text without placeholder substitution.
Literal markers such as `???`, `20??` and `??:??` in the defaults must be replaced manually in Config before opening bookings.
They are not variables and are not filled from the deadlines or time slots.

## Preview before sending

Unknown or unavailable names that match the placeholder syntax are replaced with empty text, not reported as errors.
For example, `{{assigned_time_slot}}` has no value in a verification email.
Text that does not match the placeholder syntax stays as written.
Existing templates can match forms beyond the examples, such as a trailing comma in an argument list.
Use the exact forms above.

Preview confirmation emails in the admin portal and check both HTML and plain text.
For verification emails, run a test booking and inspect the delivered message; use Mailhog in the development stack.
