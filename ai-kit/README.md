# Builder kit: have your own AI build a SWMM model

This folder is for an AI assistant (Claude Code, Codex, or any other) that is building a model from a
**Saturday-SWMM model request**. You work with your own AI on your own computer or account.
Saturday-SWMM doesn't run an AI and doesn't receive your data: the request form, the map review and
1D runs all happen in your browser.

1. Fill in the form at [saturday-swmm.com/app/#/ai-request](https://saturday-swmm.com/app/#/ai-request) and download the starter folder.
2. Unzip it, open that folder in your AI tool, and paste the request.
3. The AI sends back a layers project (.zip). Drop it on Saturday-SWMM and check each layer on the map.
4. Copy your review back to the AI. It builds the model and sends back a second .zip.
5. Check it, then run it.

| File | What it is |
|---|---|
| [INSTRUCTIONS.md](INSTRUCTIONS.md) | What the AI does, in order, and the rules it follows |
| [PROJECT-FORMAT.md](PROJECT-FORMAT.md) | The project .zip Saturday-SWMM opens, with the review file |
| [DATA-SOURCES.md](DATA-SOURCES.md) | Public US data for each layer, and what it can't tell you |
| [check_project.py](check_project.py) | Checks a project before it is handed over (plain Python 3, nothing to install) |

The starter folder already holds a copy of all of these, so an AI without web access can use them too.
