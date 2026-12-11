## ADDED Requirements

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
