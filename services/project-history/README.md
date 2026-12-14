# @overleaf/project-history

An API for converting raw editor updates into a compressed and browseable history.

## Running project-history

Follow the [local setup](../../README.md#running-locally) from the repository root. The launcher starts project-history on loopback port 3054 and history-v1 on port 3100. Both use the local document store and the same embedded cache.

## Tests

From this directory, run `corepack yarn run test:unit:_run` for unit tests. From the repository root, `npm run local:smoke` checks project history after a restart using an isolated data folder.

Copyright (c) Overleaf, 2017-2021.
