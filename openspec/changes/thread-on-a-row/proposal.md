> **Proposal only, nothing built.** Written on 11-Dec-2026 while the owner was away, at the manager session's
> direction. The owner picks an option; the spec change and tasks below describe the recommended one.

## Why

Two apps draw a conversation on a row by hand:

- Forecasting's questions on a subcategory (`shared/Questions.tsx`, 79 lines): who asked and when, the answer or
  "waiting for…", a box to ask another, and a header button listing my questions with a count of unread answers.
- Tasker's discussion on a task (`example-apps/tasker/src/Discussion.tsx`, 98 lines): messages, replies, a box.

Under both, the data is already the platform's: Forecasting's answers are Comments on the question row, and the
platform has comments, mentions and history (`comments-and-history`). What is written twice is the drawing.

## Options

**A. A shared Thread in Shop Floor (recommended).** One component draws messages (who, when, text, a reply under
it), a line for "waiting for an answer", and the box to write. Each app passes its messages and what sending does.
Forecasting's and Tasker's threads use it; "My questions" stays Forecasting's.
- For: one look for every conversation; about 45 of Forecasting's 79 lines and a similar share of Tasker's leave
  the apps. No data moves.
- Against: the two threads differ today (Tasker has replies to a message, Forecasting one answer per question),
  so the component must be drawn from both, with mockups, before it is built. A UI change for both apps.

**B. Forecasting's questions become plain Comments.** The `forecast_question` Table goes; a question is a
Comment on the line, an answer a reply.
- For: the most code and one Table removed.
- Against: a question has its own facts (who it is asked of, its status, when the answer was seen) and its own
  read rules by place. They would have to be rebuilt on Comments. Data moves.

**C. Leave it.**
- For: both threads work and are small.
- Against: a third app draws a third thread.

## Recommendation

**A, after go-live**, as a UI-route piece of work: mockups from the look kit first, agreed for both apps.
B is not worth its data move.

## What Changes (option A)

- Shop Floor: `Thread`, with a story and the look kit's drawing of it.
- Forecasting and Tasker draw their conversations with it.

## Impact

- Shop Floor: a new component. Forecasting: `shared/Questions.tsx` and its thread rules in
  `shared/forecasting.css`. Tasker: `src/Discussion.tsx`. A version step each.
