# JobOps для Windows · Android и Kotlin

[Скачать последний выпуск](https://github.com/sousneinUpd/job-ops/releases/latest) · [Инструкция для ИИ-агента](WINDOWS-HANDOFF.md) · [Исходный JobOps](https://github.com/DaKheera47/job-ops)

Этот форк помогает искать вакансии в РФ, СНГ и других странах, разбирать описания и вести собеседования на доске. База хранится на вашем ПК. При первом запуске отклики не отправляются.

### Первый запуск

1. Установите Node.js **22.22.1 или новее в линейке 22**. Для локального разбора также понадобится [Ollama для Windows](https://ollama.com/download/windows).
2. В разделе **Assets** скачайте `JobOps-Windows-…zip` и соответствующий `.zip.sha256`. Поместите их в отдельную пустую папку. В PowerShell из этой папки выполните следующие команды.

```powershell
$zip = Get-Item -Path .\JobOps-Windows-*.zip -ErrorAction Stop
if (@($zip).Count -ne 1) { throw 'Expected one Windows ZIP' }
$expected = (Get-Content -LiteralPath "$($zip.FullName).sha256" -Raw -ErrorAction Stop).Trim().Split(' ')[0]
if ((Get-FileHash -LiteralPath $zip.FullName -Algorithm SHA256).Hash -ne $expected) { throw 'SHA-256 mismatch' }
Expand-Archive -LiteralPath $zip.FullName -DestinationPath . -ErrorAction Stop
Set-Location -LiteralPath $zip.BaseName
```

3. Выберите один из вариантов запуска из распакованной папки. Первый запуск требует интернета для установки зависимостей.

| Режим | Команда PowerShell |
| --- | --- |
| Доска и поиск без загрузки модели | `.\scripts\Start-JobOps.ps1 -SkipModelDownload` |
| С локальным разбором через Qwen3 4B, около 2,5 ГБ при первой загрузке | `.\scripts\Start-JobOps.ps1` |

4. Когда появится адрес сервера, откройте [локальную панель](http://127.0.0.1:3005), создайте владельца и заполните свой профиль. Оставьте окно PowerShell открытым. Для остановки нажмите **Ctrl+C**.

**Обновление.** Сохраните резервную копию папки `data` после остановки приложения. Проверьте новую версию на копии базы. Не передавайте архив рабочей папки вместе с базой, резюме или настройками почты. Делитесь ссылкой на выпуск.

Ветка `main` содержит текущую разработку, `windows` указывает на последний опубликованный выпуск. Ниже сохранена документация оригинального проекта.

---

<div align="center">

# Job<span>Ops</span>

**One search across every board. One click to tailor your CV. One place to track it all.**

Your ironman suit for job hunting. You still apply to every job yourself. JobOps just makes you ten times faster.

<br>

<a href="https://trendshift.io/repositories/22756" target="_blank"><img src="https://trendshift.io/api/badge/repositories/22756" alt="DaKheera47%2Fjob-ops | Trendshift" style="width: 250px; height: 55px;" width="250" height="55"/></a>

[![Stars](https://img.shields.io/github/stars/DaKheera47/job-ops?style=social)](https://github.com/DaKheera47/job-ops)
[![GHCR](https://img.shields.io/badge/docker-ghcr.io-blue?logo=docker&logoColor=white)](https://github.com/DaKheera47/job-ops/pkgs/container/job-ops)
[![Release](https://github.com/DaKheera47/job-ops/actions/workflows/ghcr.yml/badge.svg)](https://github.com/DaKheera47/job-ops/actions/workflows/ghcr.yml)
[![Contributors](https://img.shields.io/github/contributors-anon/dakheera47/job-ops)](https://github.com/DaKheera47/job-ops/graphs/contributors)

<br>

800+ users · 4,000+ job searches run · #3 on GitHub Trending for TypeScript

<br>

<img width="1200" height="600" alt="JobOps Dashboard" src="https://github.com/user-attachments/assets/14fdc392-0e96-43be-bc1f-cf819ab2afc4" />

</div>

---

## What is JobOps?

JobOps searches LinkedIn, Indeed, Glassdoor and 10+ job boards from one screen, rewrites your CV for each role, scores your fit, checks visa sponsorship status, and tracks every application in one place.

It does not auto-apply. Recruiters can tell when applications are automated and it gets you blacklisted. JobOps gives you the speed without sacrificing quality.

<div align="center">

https://github.com/user-attachments/assets/ec5bc249-aad5-41f2-b1ff-f7b3b6e6f7b8

</div>

---

## Quick Start

For this fork's Windows setup and local model assignments, see the [JobOps handoff guide](WINDOWS-HANDOFF.md).

Prefer a guided walkthrough? Follow the [Self-Hosting Guide](https://jobops.dakheera47.com/docs/getting-started/self-hosting).

```bash
git clone https://github.com/DaKheera47/job-ops.git
cd job-ops
docker compose up -d
```

Open `http://localhost:3005` and follow the onboarding wizard. You'll be searching in under 10 minutes.

Sign-in uses JobOps accounts by default, and can also use Google, GitHub, or any OpenID Connect provider — see the [SSO Setup Guide](https://jobops.dakheera47.com/docs/next/getting-started/sso-setup).

---

## How It Works

| Step | What happens |
|------|-------------|
| **Search** | Scrapes 10+ job boards for roles matching your criteria |
| **Score** | AI ranks each job 0-100 against your profile |
| **Tailor** | Generates a rewritten CV matched to each job description |
| **Export** | Creates a polished PDF locally, or via [Reactive Resume](https://rxresu.me) |
| **Track** | Connects to Gmail and auto-detects interviews, offers, and rejections |

---

## Supported Job Boards

| Platform | Focus |
|----------|-------|
| LinkedIn | Global |
| Indeed | Global |
| Glassdoor | Global |
| Adzuna | Multi-country API |
| Hiring Cafe | Global |
| startup.jobs | Startup/remote roles |
| Working Nomads | Remote-only |
| Gradcracker | STEM/Grads (UK) |
| UK Visa Jobs | Sponsorship (UK) |
| Golang Jobs | Go developers |
| Seek | Australia/NZ (via Apify) |
| EuroJobs | IT roles in Europe |
| WUZZUF | Egypt (Job Board) |
| Khamsat | Egypt (Freelance) |

Custom extractors can be added via TypeScript. See the [extractor docs](https://jobops.dakheera47.com/docs/extractors/overview).

---

## Post-Application Tracking

Connect your Gmail and JobOps watches for recruiter replies automatically.

- *"We'd like to invite you to interview..."* → Status updates to **Interviewing**
- *"Unfortunately we won't be progressing..."* → Status updates to **Rejected**

No manual updates. No spreadsheets. See the [tracking docs](https://jobops.dakheera47.com/docs/features/post-application-tracking) for setup.

---

## AI Providers

JobOps works with the model provider you already use:

- Atlas Cloud
- LiteLLM (self-hosted gateway to 100+ providers: Bedrock, Azure, Vertex AI, and more)
- Codex (local app-server in Docker, authenticated with `codex login`)
- OpenAI
- Claude (Anthropic)
- GLM / Zhipu AI
- Google Gemini
- OpenRouter
- Requesty
- [API Route](https://www.api-route.com/)
- Any OpenAI-compatible endpoint (Ollama, LM Studio, etc.)

---

## Cloud

Don't want to self-host? JobOps Cloud gives you your own hosted instance with nothing to install.

<div align="center">

| | BYOK | Zero Setup |
|---|:---:|:---:|
| **Price** | £20/month | £30/month |
| **All features** | ✓ | ✓ |
| **Your own instance** | ✓ | ✓ |
| **Managed updates** | ✓ | ✓ |
| **AI provider** | Bring your own key | Included, no config needed |
| | [Get Started](https://buy.stripe.com/bJeeVc67v9S42AFeWj4c800) | [Get Started](https://buy.stripe.com/dRmbJ0cvT2pC2AF6pN4c801) |

</div>

Hosted instances may enforce per-user monthly quotas for expensive actions
such as searches, AI tailoring, Ghostwriter generations, and PDF exports. When a
hosted quota is exhausted, the action is blocked with a clear API error; local
self-hosted/default mode is unaffected unless hosted quotas are explicitly
enabled.

Self-hosted will always be free and open source.

---

## Documentation

- [Documentation Home](https://jobops.dakheera47.com/docs/)
- [Self-Hosting Guide](https://jobops.dakheera47.com/docs/getting-started/self-hosting)
- [Feature Overview](https://jobops.dakheera47.com/docs/features/overview)
- [Orchestrator Pipeline](https://jobops.dakheera47.com/docs/features/orchestrator)
- [Extractor System](https://jobops.dakheera47.com/docs/extractors/overview)
- [Troubleshooting](https://jobops.dakheera47.com/docs/troubleshooting/common-problems)

---

## Contributing

Contributions are welcome. Whether it's code, docs, or new extractors, start with [`CONTRIBUTING.md`](./CONTRIBUTING.md).

<a href="https://github.com/DaKheera47/job-ops/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=DaKheera47/job-ops" />
</a>

---

## Special Thanks

Open-source tools and communities that make JobOps possible:

- [jobspy](https://github.com/Bunsly/JobSpy) — Python-based multi-source job scraping library powering the jobspy extractor

---

## Star History

<div align="center">

<a href="https://star-history.dera.page/#DaKheera47/job-ops&type=date&legend=top-left">
<picture>
<source media="(prefers-color-scheme: dark)" srcset="https://star-history.dera.page/svg?repos=DaKheera47/job-ops&type=date&theme=dark&legend=top-left" />
<source media="(prefers-color-scheme: light)" srcset="https://star-history.dera.page/svg?repos=DaKheera47/job-ops&type=date&legend=top-left" />
<img alt="Star History Chart" src="https://star-history.dera.page/svg?repos=DaKheera47/job-ops&type=date&legend=top-left" />
</picture>
</a>

</div>

---

## Analytics

JobOps includes anonymous usage analytics (Umami) to help improve the product. To opt out, block `umami.dakheera47.com` in your firewall or DNS.

## License

**AGPLv3 + Commons Clause**

You can self-host, use, and modify JobOps freely. You cannot sell the software itself or offer paid hosted services whose value substantially comes from JobOps. See [LICENSE](LICENSE).

---

<div align="center">

Built by [Shaheer Sarfaraz](https://github.com/DaKheera47)

[Website](https://jobops.app) · [Cloud](https://jobops.app) · [Documentation](https://jobops.dakheera47.com/docs/) · [Ko-fi](https://ko-fi.com/shaheersarfaraz)

</div>
