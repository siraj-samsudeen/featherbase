## ADDED Requirements

### Requirement: An action can be for the person a column names
A workflow action MAY name a column of its Table that holds a person. Only the person in that column of the row
SHALL be able to take the action, whatever roles anyone else holds. An action MAY also name a column whose person
SHALL NOT take it. An action naming a column the Table lacks, or one that does not hold a person, SHALL be refused
when the workflow is saved.

#### Scenario: Only its sender withdraws a request

- **WHEN** a Withdraw action is for the person in the request's created-by column, and someone else holding every role tries it
- **THEN** the action is refused and the request is unchanged

#### Scenario: Its sender withdraws it

- **WHEN** the person who sent the request takes Withdraw
- **THEN** the request's state becomes Withdrawn

#### Scenario: Nobody approves their own request

- **WHEN** an Approve action bars the person in the created-by column, and the sender, who holds the Approver role, tries it
- **THEN** the action is refused

#### Scenario: A column that isn't there

- **WHEN** a workflow is saved with an action for the person in a column its Table lacks
- **THEN** the save is refused, naming the column
