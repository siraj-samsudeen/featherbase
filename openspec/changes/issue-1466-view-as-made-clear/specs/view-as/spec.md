# View As

## ADDED Requirements

### Requirement: The bar says who is viewed, by whom and until when
While a tester views as someone, every page SHALL carry a bar that names the person viewed and the tester, says the view is read-only and when it ends, and offers to switch to another person and to exit. Each person named SHALL be a link to their record where it opens for the viewer.

#### Scenario: The bar names both people and when it ends

```gherkin
Given "Asha", a System Manager who may view as others, views as "Meena", who may open people's records
When "Asha" opens a page
Then a bar says "Asha" is viewing as "Meena", that it is read-only, and the time it ends
And "Meena" and "Asha" are each a link to their record
And the bar offers to switch to another person and to exit
```

### Requirement: A list says how many rows the person reads
While a tester views as someone, every list of a table SHALL say how many of the table's rows that person reads, counted as the check of a person's access counts them and within the same short time. The table's total SHALL be told only to a tester who may know it: one who may check access, or who reads every row of the table themself. No row the person cannot read SHALL be sent.

#### Scenario: The count is what the person's own list holds

```gherkin
Given a table "Vendor Visits" with 5 visits, of which "Meena" reads the 2 she wrote
And "Asha", a System Manager who may view as others, views as "Meena"
When "Asha" asks how many rows of "Vendor Visits" the person viewed reads
Then the answer is 2 of 5 rows
And "Meena"'s own list of "Vendor Visits" holds 2 rows
And the answer holds no visit
```

#### Scenario: A tester who may not know the total is not told it

```gherkin
Given a table "Vendor Visits" with 5 visits, of which "Meena" reads the 2 she wrote
And "Priya", a View As Tester who reads none of "Vendor Visits", views as "Meena"
When "Priya" asks how many rows of "Vendor Visits" the person viewed reads
Then the answer is 2 rows, with no total
And "Priya" is not led to the check, and is refused it
```

#### Scenario: The list says the count and leads to why

```gherkin
Given a table "Vendor Visits" with 5 visits, of which "Meena" reads the 2 she wrote
And "Asha", a System Manager who may view as others, views as "Meena"
When "Asha" opens the list of "Vendor Visits"
Then the list says it shows 2 of 5 rows
And asking why shows the check of "Meena" on "Vendor Visits", step by step, without leaving the list
```

### Requirement: Read-only is said, not only shown
While a tester views as someone, a record SHALL say that the view is read-only where it would otherwise only lack a way to save. A change asked for in the person's name SHALL be refused in the same plain words.

#### Scenario: A record says why it offers no change

```gherkin
Given a table "Vendor Visits" with 5 visits, of which "Meena" reads the 2 she wrote and may change them
And "Asha", a System Manager who may view as others, views as "Meena"
When "Asha" opens one of the visits "Meena" wrote
Then the record says View as is read-only, and that exiting it is the way to change the visit
And a change to the visit asked for as "Meena" is refused in the same words
```

### Requirement: Viewing starts from the pages about a person, and exit returns
Someone who may view as a person SHALL be able to start from the check of that person's access and from the page of what that person can see. Exiting SHALL return the tester to the page they started from.

#### Scenario: Offered on the page of what a person can see

```gherkin
Given "Asha", a System Manager who may view as others
When "Asha" opens the page of what "Meena" can see
Then the page offers to view as "Meena"
And it is not offered to someone who may not view as "Meena"
```

#### Scenario: Exit returns to where the tester started

```gherkin
Given "Asha" started viewing as "Meena" from the check of "Meena" on "Vendor Visits"
When "Asha" exits
Then "Asha" is back on that check, as themself
```
