## ADDED Requirements

### Requirement: A row can be merged into another row of its Table
A Table MAY declare a column that names the row a row was merged into. Merging a row SHALL set that column and
retire the row, and SHALL change no other row: whatever pointed at the merged row still points at it. A merged row
SHALL NOT be accepted as a new value anywhere; the refusal SHALL name the row that was kept. A row SHALL NOT be
merged into itself, into a retired row or into a row that was itself merged.

#### Scenario: Merge a duplicate

- **WHEN** someone who may retire rows of the Table merges "Rainy week" into "Bad weather"
- **THEN** "Rainy week" is retired and says it was merged into "Bad weather"
- **AND** the rows that named "Rainy week" still name it

#### Scenario: A merged row is not offered again

- **WHEN** a save names "Rainy week" as a new value after the merge
- **THEN** the save is refused, saying to use "Bad weather"

#### Scenario: Not into itself

- **WHEN** someone merges a row into itself
- **THEN** the merge is refused
