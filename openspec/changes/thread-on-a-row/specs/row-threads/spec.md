## ADDED Requirements

### Requirement: A conversation on a row is drawn one way
A conversation on a row SHALL be drawn by one shared component in every app: each message with who wrote it, as a
link that opens them where the viewer may, and when; an answer under what it answers; and a plain line while a
message waits for an answer. The box to write SHALL be drawn only for someone who may write.

#### Scenario: A question waiting for its answer

- **WHEN** someone opens a row with a question nobody has answered
- **THEN** the question shows who asked and when, and a line says it is waiting

#### Scenario: Someone who may not write

- **WHEN** someone who may read the row but not write on it opens the conversation
- **THEN** the messages are shown and no box to write is drawn
