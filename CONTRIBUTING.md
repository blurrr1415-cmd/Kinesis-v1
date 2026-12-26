# Helping with Kinesis

Found a problem? Open an issue and say what you filmed, from which side, and what looked wrong. Please don't attach
videos of people: a description or a screenshot of the skeleton is enough.

## Changing the code

```bash
npm install
npm run setup:tracking
npm run dev
```

Before a pull request, check that `npm test` and `npm run build` pass. If you change the tracking, include the output of
`npm run accuracy` from before and after.

## Ground rules

- Keep it simple. A coach should understand every word on the screen.
- Nothing leaves the device: no analytics, no outside requests.
- Never commit videos or pictures of real people.
- Say when a number is an estimate. Don't add wording that diagnoses or predicts injury.
- New measurements need a plain explanation in `src/learn.js` and a test.

Contributions are licensed the same way as the file they change: GNU AGPL v3 or later for the app, and both that and MIT for
the [library's files](lib/README.md#licence).
