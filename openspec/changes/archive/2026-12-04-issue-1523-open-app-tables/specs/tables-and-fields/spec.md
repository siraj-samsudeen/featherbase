# Tables and Fields

## MODIFIED Requirements

### Requirement: Rename a custom Table and keep what it holds

A System Manager SHALL be able to rename a Table made in the builder or by an
import, or one an app installed. Its rows and everything that names the Table
SHALL move to the new name together, and a later re-import SHALL keep the
edits people made before the rename. Platform and data-source Tables keep
their names.

#### Scenario: A corrected plant keeps its correction and history

```gherkin
Given a table "SAP Plant" whose plant 8151 a person corrected to "Chennai"
When the System Manager renames the table to "Plant"
Then plant 8151 of "Plant" reads "Chennai", with the correction in its history
And importing the source again keeps "Chennai"
```
