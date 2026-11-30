# Act As

## MODIFIED Requirements

### Requirement: A tester works as another person
A person a System Manager has made an Act As Tester SHALL be able to choose another person and change things as that person does, on any instance, whichever apps it runs. A change succeeds exactly when the person could make it themselves, and is refused when they could not.

#### Scenario: The change is the person's

```gherkin
Given an instance that runs only Tasker and Tickets, a System Manager has made Priya an Act As Tester, and Meena can change her own tasks
When Priya acts as Meena and changes one of Meena's tasks
Then the task is changed, and it reads as changed by Meena
```

#### Scenario: What the person cannot do is refused

```gherkin
Given Priya may act as others, and Meena can change only her own tasks
When Priya acts as Meena and changes a task that is someone else's
Then it is refused, and the task is as it was
```
