## ADDED Requirements

### Requirement: A page's views are tabs a link can open
The shared tabs SHALL be able to keep the chosen tab in the page's address, so a link or a reload opens the same
view, and the first tab SHALL need nothing in the address. A view that is not shown SHALL keep what was typed in
it. A tab MAY open another page instead of a view.

#### Scenario: A link opens a view

- **WHEN** someone opens a page's address that names its Approvals view
- **THEN** the Approvals tab is the chosen one

#### Scenario: Drafts survive a change of view

- **WHEN** someone types a note in one view, opens another, and comes back
- **THEN** the note is still there

### Requirement: The shared tabs have two looks, each with its place
The shared tabs SHALL offer a track look for the sections of one record and an underlined look for a page's own
views. Both SHALL move with the arrow, Home and End keys.

#### Scenario: A page's views are underlined

- **WHEN** a review page shows its views
- **THEN** they are one underlined row, the chosen one marked
