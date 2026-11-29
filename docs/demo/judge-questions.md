# Likely questions, honest answers (draft)

**What stops the AI making things up?** Every fact carries a quote, and code checks the quote is on that slide. A second agent reviews the fact. It can still misread a correct quote, so the lecturer can review and hide.

**Does a lecturer approve everything?** No. Facts that pass both checks are used automatically; the lecturer can hide or edit them, and releases the games.

**What if a slide contains instructions to the AI?** Slide text is treated as data, and a code check rejects facts that read like instructions. It is a pattern list, so it is not a guarantee.

**Can students cheat by reading the page?** Answer keys stay on the server; an answer is sent only once the item is finished.

**What can the lecturer see about one student?** Nothing. Class totals only, never who answered what. Live counts are real from the first answer; a deployment can hide small counts with one setting (`MIN_GROUP_SIZE`). The alert and the summary wait for at least 3 answers before calling a topic weak.

**Where does the data go?** Slide text goes to the model provider; lecture audio goes to ElevenLabs. Storage is a local SQLite file. A real deployment would need consent, retention rules and a data protection review.

**Does it work on any deck?** Text PDFs only. Diagrams, formulas and code layout can be lost, and the app names those slides.

**Does it improve learning?** We have not measured it. A pilot would compare first-try scores and later recall.

**Was AI used to build it?** Yes, coding agents wrote much of it, with the team deciding what to build. (Check this wording matches how your team worked and the event's rules.)
