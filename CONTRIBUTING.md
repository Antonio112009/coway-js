# Contributing

Branch from development and target it in your pull request. Use Node.js 24 LTS
and run npm ci, npm run lint, npm test and npm run build. Use mocked API
responses in tests and remove personal data before sharing a reproduction.

## Device API

Keep device operations on `PurifierDevice` and account polling on
`DeviceCollection`. Add model rules in `src/devices/capabilities.ts` and
test both command encoding and parsing. Keep device identifiers and credentials
out of fixtures from real accounts.

Run `npm run prepublishOnly` and `npm run check:package`. The latter installs
the package in an isolated directory and verifies both Node module formats and
their TypeScript declarations. Live tests require explicit opt-in and can change
real settings.

## Releases

Merge feature PRs into `development`. Apply exactly one version label to the
release PR into `main`. The release workflow bumps the version, tags the commit,
attaches the installable tarball to GitHub and attempts to publish the same file
to npm. Confirm the npm registry version separately. If npm authorization fails,
configure publishing and rerun the failed job for the same tag.
