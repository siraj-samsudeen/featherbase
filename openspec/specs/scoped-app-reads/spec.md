# scoped-app-reads Specification

## Purpose
An app's rows reach each person only within the places the org chart gives them (their stores, sections and subcategories), with no per-person grants, the same way for its read-only copies and its own Tables.

## Requirements

### Requirement: A Table about places is read within each person's places
A read-only copy (by its dataset's filters) or an app's own Table (by `scopedTables`) SHALL be read only within each person's places, by the dataset rule, on every read path: lists, counts, single rows, Sub-table rows and live updates. A row the person wrote SHALL always be theirs. A System Manager SHALL NOT be narrowed.

#### Scenario: A section's answers, and no other

```gherkin
Given a review Table holds an answer at store "9001" for subcategory "000000001" and one for subcategory "000000004"
And the reader's only place is store "9001" with subcategory "000000001"
When the reader lists the review Table
Then it answers the first answer only
And opening the second answer is refused
```

#### Scenario: A place the Table cannot apply adds nothing

```gherkin
Given a reader's place names a filter the Table does not map
When the reader lists the Table
Then that place adds no rows
```

#### Scenario: Someone with no places sees only what they wrote

```gherkin
Given the org chart gives the reader no place
When the reader saves an answer and lists the review Table
Then the list holds that answer only
```

#### Scenario: A row outside one's places is not changed

```gherkin
Given the reader's only place is store "9001"
When the reader changes an answer at store "9002"
Then the change is refused
```

### Requirement: A person can ask how many places they have
The platform SHALL answer the signed-in person how many places the instance's org-chart scope provider gives them, so an app's page can tell "you have no access" from "nothing is loaded yet" without a read of its own. It SHALL answer none, never refuse, when the instance has no provider, the provider is not set up or fails, or it gives the person nothing. It SHALL say nothing about anyone else's places.

#### Scenario: Someone with places is told how many

```gherkin
Given the org chart gives the reader two places
When the reader asks how many places they have
Then the answer is 2
```

#### Scenario: Someone with no places is told none

```gherkin
Given the org chart gives the reader no place
When the reader asks how many places they have
Then the answer is 0
```
