# Contributing to Azure Lab Portal

This is a community-maintained sample, not an official Microsoft product or support channel.
Contributions and suggestions are welcome on a best-effort basis.

By submitting a contribution, you confirm that you have the right to contribute it under the
project's [MIT license](LICENSE). Retain applicable copyright and third-party notices.
This repository does not use a Microsoft CLA bot.

 - [Code of Conduct](#coc)
 - [Issues and Bugs](#issue)
 - [Feature Requests](#feature)
 - [Submission Guidelines](#submit)

## <a name="coc"></a> Code of Conduct
Help us keep this project open and inclusive. Please read and follow our [Code of Conduct](.github/CODE_OF_CONDUCT.md).

## <a name="issue"></a> Found an Issue?
If you find a bug in the source code or a mistake in the documentation, you can help us by
[submitting an issue](#submit-issue) to the GitHub Repository. Even better, you can
[submit a Pull Request](#submit-pr) with a fix.

Please don't report security vulnerabilities through public issues; see [SECURITY.md](SECURITY.md).

## <a name="feature"></a> Want a Feature?
You can *request* a new feature by [submitting an issue](#submit-issue) to the GitHub
Repository. If you would like to *implement* a new feature, please submit an issue with
a proposal for your work first, to be sure that we can use it.

* **Small Features** can be crafted and directly [submitted as a Pull Request](#submit-pr).

## <a name="submit"></a> Submission Guidelines

### <a name="submit-issue"></a> Submitting an Issue
Before you submit an issue, search the archive, maybe your question was already answered.

If your issue appears to be a bug, and hasn't been reported, open a new issue.
Help us to maximize the effort we can spend fixing issues and adding new
features, by not reporting duplicate issues.  Providing the following information will increase the
chances of your issue being dealt with quickly:

* **Overview of the Issue** - if an error is being thrown a non-minified stack trace helps
* **Version** - what version is affected (shown in the badge at the bottom left of each app, e.g. 0.1.2)
* **Motivation for or Use Case** - explain what are you trying to do and why the current behavior is a bug for you
* **Browsers and Operating System** - is this a problem with all browsers?
* **Reproduce the Error** - provide a live example or a unambiguous set of steps
* **Related Issues** - has a similar issue been reported before?
* **Suggest a Fix** - if you can't fix the bug yourself, perhaps you can point to what might be
  causing the problem (line of code or commit)

Don't include activation codes, Temporary Access Passes, tenant names or other details of your
deployment in issues or logs you attach.

You can file new issues by providing the above information at
[https://github.com/jon-soong-msft/azure-lab-portal/issues/new](https://github.com/jon-soong-msft/azure-lab-portal/issues/new).

### <a name="submit-pr"></a> Submitting a Pull Request (PR)
Before you submit your Pull Request (PR) consider the following guidelines:

* Search the repository's [pull requests](https://github.com/jon-soong-msft/azure-lab-portal/pulls) for an open or closed PR
  that relates to your submission. You don't want to duplicate effort.

* Fork this repository and make your changes on a branch in your fork.

* Run the tests for the parts you changed:

    ```shell
    cd app
    npm ci && npm test                            # student portal
    cd ../admin
    npm ci && npm run typecheck && npm test       # backoffice (server and web)
    ```

* Commit your changes using a descriptive commit message
* Push your fork to GitHub:
* In GitHub, create a pull request
* If we suggest changes then:
  * Make the required updates.
  * Update your branch and push it to your fork (this updates the pull request):

    ```shell
    git push
    ```

That's it! Thank you for your contribution!
