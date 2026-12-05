# Table Deletion

## REMOVED Requirements

### Requirement: An installed app's table is removed by uninstalling the app

**Reason**: Replaced by "An installed app's table can be deleted on its own".

**Migration**: None.

## ADDED Requirements

### Requirement: An installed app's table can be deleted on its own

A table an installed app added SHALL be deletable like any other table. The app stays installed without it, and uninstalling the app later removes the tables it still has.

#### Scenario: The app stays installed without the deleted table

```gherkin
Given an installed app that added the tables Region and Site
When the user deletes Region
Then Region is gone and the app is still installed
And uninstalling the app removes Site
```
