# Third-party icons: IntelliJ Platform New UI ("expui") icons

These SVG files were copied unmodified from the open-source repository
https://github.com/JetBrains/intellij-community (master, commit 547df7262a046444ec82cdb12e046e7e08a18768, 2026-12-02).

Source locations and layout:

- `<dir>/*.svg` (`actions`, `vcs`, `diff`, `general`, `nodes`, `fileTypes`, `toolwindows`, `toolbar`, `inline`, `status`, `gutter`, `graph`, `hierarchy`, `progress`, `ide`, `run`)
  come from `platform/icons/src/expui/<dir>/` (the New UI icon set; each icon has a `_dark` variant, some also `@20x20` / `@14x14` variants).
  The relative sub-folder names are preserved.
- `module-icons/dvcs/cherryPick*.svg` from `platform/dvcs-impl/shared/resources/icons/new/`
- `module-icons/vcs-impl/stash*.svg` from `platform/vcs-impl/resources/icons/new/`
- `module-icons/git4idea/worktree*.svg` from `plugins/git4idea/backend/resources/icons/`
- `LICENSE.txt` and `NOTICE-intellij-community.txt` are the repository's root `LICENSE.txt` and `NOTICE.txt`.

License: the intellij-community source (including its icons) is published under the Apache License 2.0
(https://www.apache.org/licenses/LICENSE-2.0). NOTE: the root `LICENSE.txt` of the cloned revision is the
"JetBrains Open-Source Build Terms" (which govern JetBrains' open-source *builds* and state that the source is under Apache 2.0);
it does not contain the Apache 2.0 text itself. The Apache 2.0 text is in `LICENSE-Apache-2.0.txt`.
Icons are copyright JetBrains s.r.o.

No JetBrains product logos or product icons (IDEA, PyCharm, Toolbox, etc.) are included on purpose; folders such as
`ide`, `toolwindows` and `fileTypes` contain only generic UI / file-type glyphs (if you spot a product mark, delete it).
The icon-ownership notes of the upstream repo are in `platform/icons/src/expui/icon-robots.txt`.
