# Repository guide

- Keep [README.md](README.md) short. Put clone, preview, scraper, archive, deployment, and test instructions in [SETUP.md](SETUP.md).
- The parking SQLite database and generated replay JSON are not part of the checkout. Use a disposable database or export when validating changes; do not overwrite an existing archive.
- Use [.github/workflows/ci.yml](.github/workflows/ci.yml) for the check matrix and [visualization/MAP-SOURCES.md](visualization/MAP-SOURCES.md) for map sources and regeneration.
