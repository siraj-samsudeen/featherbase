## ADDED Requirements

### Requirement: An app's adopted Tables are compared with what it declares

Instance health SHALL have one check per installed app that declares Tables by
a plain name, "Tables match the app", listing where those Tables differ from
the app's declaration: a column the instance added, and each property the app
declares that the Table holds differently. It SHALL be a warning, never a
fault, and say how to reconcile it.

#### Scenario: An adopted Table with an extra column

- **WHEN** an app took over a hand-made Site that keeps its own column
  "region" and labels "site_name" differently
- **THEN** the app's "Tables match the app" check names Site, "region" and the
  differing label
- **AND** it says the instance's values stay until a new version of the app
  declares them
