# View As

## MODIFIED Requirements

### Requirement: A tester sees what another person sees
A person a System Manager has made a View As Tester SHALL be able to choose another person and see every page as that person does, on any instance, whichever apps it runs. They do not need that person's password.

#### Scenario: Viewing as a colleague without Dash

```gherkin
Given an instance that runs only Tasker and Tickets, and a System Manager has made Priya a View As Tester
When Priya views as Meena
Then Priya sees Meena's tasks and tickets, not her own
```

#### Scenario: Leaving returns the tester to their own view

```gherkin
Given Priya is viewing as Meena
When Priya stops viewing
Then she sees her own tasks and tickets again
```

### Requirement: Finding a person to view
The tester SHALL be able to find a person by name, by email, or by a role they hold, and see each person's email and roles beside their name. An app that knows more about people also lets them be found by its own words and says who they are in its words. People they viewed lately and most often are offered without searching.

#### Scenario: Finding a colleague by a role

```gherkin
Given Meena holds the Tickets Support role
When Priya looks for "tickets support"
Then Meena is offered, with her email and her roles
```

#### Scenario: An app adds its own words

```gherkin
Given Dash knows Meena as the Team Leader at Lakeside
When Priya looks for "Team Leader Lakeside"
Then Meena is offered, with her code, her job and her store
```

## ADDED Requirements

### Requirement: Testing is given only by hand
The View As Tester and Act As Tester roles SHALL reach a person only when a System Manager gives them to that person. They are never given to everyone who signs in, never through an app's roles or the org chart, and holding System Manager does not include them.

#### Scenario: Not for everyone who signs in

```gherkin
Given a System Manager
When they add View As Tester to the roles everyone who signs in holds
Then it is refused, as System Manager is
```

#### Scenario: A System Manager is not a tester by being one

```gherkin
Given Arun is a System Manager and not a View As Tester
When Arun opens the bar
Then he is offered no viewing or acting as anyone
```
