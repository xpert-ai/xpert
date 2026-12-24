---
'@xpert-ai/contracts': patch
'@xpert-ai/xpert-api': patch
'@xpert-ai/server-ai': patch
'@xpert-ai/xpert-ui': patch
'@xpert-ai/desktop': patch
---

Handle manual project creation for both ChatKit's project selector and application views on Web and Desktop. The matching ChatKit UI renders a single dialog. The signed-in host checks the source, previews the team, creates the project and reopens the originating view without repeating the write.
