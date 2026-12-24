# Changelog

## 0.1.0 (Dec 23 2026)

- First version: Gusto source for Rosetta Inlet, as a config file run by the core's connector engine with a sign-in hook that keeps the refresh token Gusto replaces. Reads the company, locations, departments, employees, jobs, contractors, pay schedules, time off policies, earning types, company benefits and admins (full refresh), and payrolls, employees' pay in each payroll (incremental on `check_date`) and contractor payments (incremental on `date`) of a Gusto company through the Gusto API, version 2026-12-01. Sensitive personal fields are left out. Tested on recorded responses in the API's documented shape, not on a real company yet.
