# JeyaRama client apps

Conventions shared by every JeyaRama app in this folder (`dash/` today). Each
instance's settings and setup are in `instances/<instance>/` (ADR 0014); no
secret or host detail goes there.

- **Amounts:** Indian digit grouping (`12,34,567`) with the `₹` prefix, never
  million/billion or a "K" tier.
  - Summary amounts (how big is this?) use the lakh/crore ladder: under ₹1,000
    as is, then grouped rupees, `₹2.48 L` from one lakh, `₹1.74 Cr` from one
    crore.
  - Amounts that must foot, are paid, are a unit price or are audit evidence
    are exact at any size (`₹14,32,109.50`), never scaled.
- **Dates:** `DD-Mon-YYYY` (`15-Jul-2026`); months `Mon'YY` (`Jul'26`). Never
  slash forms.
- **Words:** say "subcategory", never "material group", in anything a person
  reads.
- **Rows the code relies on are declared, not loaded** (owner, 02-Dec-2026,
  #1505). When a page, check or job needs a row to exist with certain values
  (a reason list, a status, a type), declare it in the app's
  `featherbase.json`:
  - put it under `rows` on the app's own Table;
  - add an `addRow`, `alterRow` or `retireRow` step in the version that
    changes it.

  Never seed it with a script, an Admin import or instance settings. The test:
  would the app break if this row were missing or different? Lock what the
  code reads (a reason's direction). List wording and order in the Table's
  `seeded_columns`: they are filled once, then edited in Admin and never
  overwritten. Rows people add as they work are not declared.

  When designing an app or a change, list these rows with the Tables. Give each
  one a fixed snake_case id: the code names the row by that id, and production
  may already hold it.

