# Code signing policy

> **Status: not in effect yet.** No release has been signed. The project has applied to the SignPath Foundation and is waiting for an answer. This is the policy that will apply.

Windows installers and executables of AwesomeSheet are signed with a certificate provided by the SignPath Foundation, using the free open-source program of SignPath.io.

> Free code signing provided by [SignPath.io](https://about.signpath.io), certificate by [SignPath Foundation](https://signpath.org).

## What is signed
- `AwesomeSheet.exe` and the installer `AwesomeSheet-<version>-setup.exe`, built from the source in this repository by the automated GitHub Actions workflow `.github/workflows/release.yml`. Only release tags (`v*`) are signed.
- Nothing is signed from a developer's own computer. Every signed file can be traced to a commit in this repository.
- Each release is approved by hand before it is signed.
- Dependencies are open source (see [build/THIRD_PARTY_NOTICES.txt](build/THIRD_PARTY_NOTICES.txt)). The AI models are not part of the download; the user chooses whether to download one, and they are not signed by us.

## Roles
| Role | Who |
|---|---|
| Authors and committers | [zendrya2](https://github.com/zendrya2) |
| Reviewers | [zendrya2](https://github.com/zendrya2) |
| Approvers (release signing) | [zendrya2](https://github.com/zendrya2) |

Maintainers must use multi-factor authentication on GitHub and on SignPath.

## Privacy policy
This program will not transfer any information to other networked systems unless specifically requested by the user or the person installing or operating it. It uses the network only for:

- downloading an AI model file from huggingface.co, when the user starts it from the assistant panel;
- **Data > Get data** and **Refresh data**, which read the web addresses the user enters (sending the API key the user gives for that address, if any);
- **Help > Check for updates**, and the same check when the app starts if the user turns that on (off by default): one request to GitHub for this project's latest release;
- opening links and the download page in the user's own browser.

Spreadsheet contents are never sent anywhere; the AI runs on the user's computer. There is no analytics and no account.

### Services the program can contact
Each of these is contacted only when the feature is used, and, like any web server, sees the computer's IP address. Its own privacy policy applies.

| Service | Contacted when | Its privacy policy |
|---|---|---|
| Hugging Face (huggingface.co) | the user downloads a model | [privacy policy](https://huggingface.co/privacy) |
| GitHub | the update check, or opening the download page | [privacy statement](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement) |
| Frankfurter | Get data: exchange rates | [keeps no request logs](https://frankfurter.dev/#faq) |
| World Bank | Get data: population, GDP, inflation | [privacy notice](https://www.worldbank.org/en/about/legal/privacy-notice) |
| Nager.Date | Get data: public holidays | [privacy policy](https://nagerholidays.com/legal/privacy) |
| US Geological Survey | Get data: earthquakes | [privacy policy](https://www.doi.gov/privacy) |
| Any other web address | the user types it into Get data | that site's own policy |

## Reporting a problem
Open an issue in this repository. Reports of abuse or misuse of the signed software will be investigated with SignPath Foundation.
