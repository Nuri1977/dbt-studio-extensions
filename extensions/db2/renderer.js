// UI half of the IBM Db2 extension: the tiles, forms and icons of the two
// Db2 connections. A plain script in AMD shape, written without a build
// step so the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.db2',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // Writes the user name and password to Studio's keystore under the
    // connection's name (an empty one is removed), so dbt finds them.
    const storeLogin = async (secure, conn) => {
      if (!secure) return;
      const put = async (value, set, remove) => {
        const text = value == null ? '' : String(value);
        if (text) await set(text, conn.name);
        else if (remove) await remove(conn.name);
      };
      await put(conn.username, secure.setDatabaseUsername, secure.deleteDatabaseUsername);
      await put(conn.password, secure.setDatabasePassword, secure.deleteDatabasePassword);
    };

    const SQL_RULES = { quote: 'double', folding: 'upper', limit: 'fetch' };

    // The same facts as in main.js.
    const descriptors = {
      db2: {
        type: 'db2',
        displayName: 'IBM Db2',
        capabilities: { dbt: true },
        sql: { rules: SQL_RULES },
      },
      db2i: {
        type: 'db2i',
        displayName: 'IBM Db2 for i',
        capabilities: { dbt: true },
        sql: { rules: SQL_RULES },
      },
    };

    // The IBM DB2 logo (IBM in black, DB2 in green), as used by Apache Superset (github.com/apache/superset-site, img/databases/ibm-db2.svg).
    const LOGO = 'data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iNjAwIiBoZWlnaHQ9IjI2MyIgdmlld0JveD0iMCAwIDYwMCAyNjMiIGZpbGw9Im5vbmUiIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyI+CjxnIGNsaXAtcGF0aD0idXJsKCNjbGlwMCkiPgo8cGF0aCBmaWxsLXJ1bGU9ImV2ZW5vZGQiIGNsaXAtcnVsZT0iZXZlbm9kZCIgZD0iTTAuMDQ4ODI4MSAyMjQuMDQ3SDMwMC44MDlWMzguMDA1OEgwLjA0ODgyODFWMjI0LjA0N1oiIGZpbGw9IiMxQjE5MTgiLz4KPHBhdGggZmlsbC1ydWxlPSJldmVub2RkIiBjbGlwLXJ1bGU9ImV2ZW5vZGQiIGQ9Ik0yNDYuMjQ1IDk2LjA1ODVIMjExLjIzOEwyMTMuMzkzIDkwLjAyNDVIMjQ2LjI0NVY5Ni4wNTg1WiIgZmlsbD0id2hpdGUiLz4KPHBhdGggZmlsbC1ydWxlPSJldmVub2RkIiBjbGlwLXJ1bGU9ImV2ZW5vZGQiIGQ9Ik0xNTIuOTE5IDkwLjAyMTZMMTg1LjQyMiA5MC4wMTg4TDE4Ny41NTEgOTYuMDY5OEMxODcuNTY2IDk2LjA2MTMgMTUyLjkzIDk2LjA3ODIgMTUyLjkzIDk2LjA2OThDMTUyLjkzIDk2LjA2MTMgMTUyLjkwOCA5MC4wMjQ1IDE1Mi45MTkgOTAuMDI0NVY5MC4wMjE2WiIgZmlsbD0id2hpdGUiLz4KPHBhdGggZmlsbC1ydWxlPSJldmVub2RkIiBjbGlwLXJ1bGU9ImV2ZW5vZGQiIGQ9Ik0xMjcuMTA0IDkwLjAyMTdDMTMyLjQ2MiA5MC41MzcyIDEzNy4xMTggOTIuNDQ3MSAxNDEuMDg1IDk2LjA2OThDMTQxLjA4NSA5Ni4wNjk4IDgyLjE2OTkgOTYuMDc1NCA4Mi4xNjk5IDk2LjA2OThDODIuMTY5OSA5Ni4wNjEzIDgyLjE2OTkgOTAuMDIxNyA4Mi4xNjk5IDkwLjAyMTdIMTI3LjEwNFoiIGZpbGw9IndoaXRlIi8+CjxwYXRoIGZpbGwtcnVsZT0iZXZlbm9kZCIgY2xpcC1ydWxlPSJldmVub2RkIiBkPSJNMzUuOTM1NSA5Ni4wNTg1SDc2Ljg2NjdWOTAuMDIxN0gzNS45MzU1Vjk2LjA1ODVaIiBmaWxsPSJ3aGl0ZSIvPgo8cGF0aCBmaWxsLXJ1bGU9ImV2ZW5vZGQiIGNsaXAtcnVsZT0iZXZlbm9kZCIgZD0iTTI0Ni4yNDQgMTA3LjM4NkgyMDcuMjIzQzIwNy4yMjMgMTA3LjM4NiAyMDkuMzUyIDEwMS4zOCAyMDkuMzM4IDEwMS4zNzdIMjQ2LjI0NFYxMDcuMzg2WiIgZmlsbD0id2hpdGUiLz4KPHBhdGggZmlsbC1ydWxlPSJldmVub2RkIiBjbGlwLXJ1bGU9ImV2ZW5vZGQiIGQ9Ik0xOTEuNTcxIDEwNy4zOTFIMTUyLjkxNlYxMDEuMzc3SDE4OS40NTNMMTkxLjU3MSAxMDcuMzkxWiIgZmlsbD0id2hpdGUiLz4KPHBhdGggZmlsbC1ydWxlPSJldmVub2RkIiBjbGlwLXJ1bGU9ImV2ZW5vZGQiIGQ9Ik0xNDUuNjc0IDEwMS4zNzRDMTQ2LjQ1MiAxMDMuMzU3IDE0Ny4zNyAxMDUuMDUzIDE0Ny4zNyAxMDcuMzgzSDgyLjE4MTZWMTAxLjM3NEgxNDUuNjc0WiIgZmlsbD0id2hpdGUiLz4KPHBhdGggZmlsbC1ydWxlPSJldmVub2RkIiBjbGlwLXJ1bGU9ImV2ZW5vZGQiIGQ9Ik0zNS45MzU1IDEwNy4zODNINzYuODY2N1YxMDEuMzc0SDM1LjkzNTVWMTA3LjM4M1oiIGZpbGw9IndoaXRlIi8+CjxwYXRoIGZpbGwtcnVsZT0iZXZlbm9kZCIgY2xpcC1ydWxlPSJldmVub2RkIiBkPSJNMjAzLjIzIDExOC43MzhMMjA1LjM3NCAxMTIuNzA0TDIzNC42NzEgMTEyLjcxM1YxMTguNzI0TDIwMy4yMyAxMTguNzM4WiIgZmlsbD0id2hpdGUiLz4KPHBhdGggZmlsbC1ydWxlPSJldmVub2RkIiBjbGlwLXJ1bGU9ImV2ZW5vZGQiIGQ9Ik0xOTMuNDUzIDExMi43MDFMMTk1LjU4NSAxMTguNzM4SDE2NC40NDNWMTEyLjcwMUgxOTMuNDUzWiIgZmlsbD0id2hpdGUiLz4KPHBhdGggZmlsbC1ydWxlPSJldmVub2RkIiBjbGlwLXJ1bGU9ImV2ZW5vZGQiIGQ9Ik0xNDcuODg2IDExMi43MDFDMTQ3Ljg4NiAxMTQuNzY5IDE0Ny42MjcgMTE2LjkyNyAxNDcuMDI0IDExOC43MzhIMTI5LjE3NlYxMTIuNzAxSDE0Ny44ODZaIiBmaWxsPSJ3aGl0ZSIvPgo8cGF0aCBmaWxsLXJ1bGU9ImV2ZW5vZGQiIGNsaXAtcnVsZT0iZXZlbm9kZCIgZD0iTTQ3LjM0MzggMTE4LjczNUg2NC45MzZWMTEyLjczSDQ3LjM0MzhWMTE4LjczNVoiIGZpbGw9IndoaXRlIi8+CjxwYXRoIGZpbGwtcnVsZT0iZXZlbm9kZCIgY2xpcC1ydWxlPSJldmVub2RkIiBkPSJNOTQuMDIxNSAxMTguNzM1SDExMS41ODNWMTEyLjcwMUg5NC4wMjE1VjExOC43MzVaIiBmaWxsPSJ3aGl0ZSIvPgo8cGF0aCBmaWxsLXJ1bGU9ImV2ZW5vZGQiIGNsaXAtcnVsZT0iZXZlbm9kZCIgZD0iTTE4MS43NDMgMTI1LjI1NEMxODEuNzQzIDEyNS4yNTQgMTgxLjc0NSAxMjkuODIzIDE4MS43NDMgMTI5LjgzMkgxNjQuNDQzVjEyMy44MjZIMTk3LjQxMUwxOTkuNDU5IDEyOS40MjZDMTk5LjQ2NyAxMjkuNDI5IDIwMS40MzEgMTIzLjgxMiAyMDEuNDM2IDEyMy44MjNIMjM0LjY2M1YxMjkuODMySDIxNy40NDVDMjE3LjQ0NSAxMjkuODIzIDIxNy40MzcgMTI1LjI1NyAyMTcuNDM3IDEyNS4yNTdMMjE1Ljg0MiAxMjkuODMyTDE4My4zMzEgMTI5LjgyM0wxODEuNzQzIDEyNS4yNTRaIiBmaWxsPSJ3aGl0ZSIvPgo8cGF0aCBmaWxsLXJ1bGU9ImV2ZW5vZGQiIGNsaXAtcnVsZT0iZXZlbm9kZCIgZD0iTTk0LjAyMTUgMTIzLjgyM0gxNDQuNDM3QzE0My4zMzMgMTI1LjgzNCAxNDEuMzMzIDEyOC4yNzkgMTM5LjQzNCAxMjkuODMyQzEzOS40MzQgMTI5LjgzMiA5NC4wMjE1IDEyOS44NCA5NC4wMjE1IDEyOS44MzJDOTQuMDIxNSAxMjkuODIzIDk0LjAyMTUgMTIzLjgzNCA5NC4wMjE1IDEyMy44MjNaIiBmaWxsPSJ3aGl0ZSIvPgo8cGF0aCBmaWxsLXJ1bGU9ImV2ZW5vZGQiIGNsaXAtcnVsZT0iZXZlbm9kZCIgZD0iTTQ3LjM0MzggMTI5LjgzMkg2NC45MzZWMTIzLjgyM0g0Ny4zNDM4VjEyOS44MzJaIiBmaWxsPSJ3aGl0ZSIvPgo8cGF0aCBmaWxsLXJ1bGU9ImV2ZW5vZGQiIGNsaXAtcnVsZT0iZXZlbm9kZCIgZD0iTTIxNy40NDcgMTQxLjE1NkgyMzQuNjY1VjEzNS4xNUgyMTcuNDQ3VjE0MS4xNTZaIiBmaWxsPSJ3aGl0ZSIvPgo8cGF0aCBmaWxsLXJ1bGU9ImV2ZW5vZGQiIGNsaXAtcnVsZT0iZXZlbm9kZCIgZD0iTTE4MS43NDMgMTM1LjE1SDE2NC40NDNWMTQxLjE1NkMxNjQuNDMyIDE0MS4xNTMgMTgxLjc0NSAxNDEuMTU5IDE4MS43NDUgMTQxLjE1NkMxODEuNzQ1IDE0MS4xNTMgMTgxLjc2NSAxMzUuMTUgMTgxLjc0MyAxMzUuMTVaIiBmaWxsPSJ3aGl0ZSIvPgo8cGF0aCBmaWxsLXJ1bGU9ImV2ZW5vZGQiIGNsaXAtcnVsZT0iZXZlbm9kZCIgZD0iTTIxMy45NyAxMzUuMTVDMjEzLjg5MSAxMzUuMTQyIDIxMS45NTMgMTQxLjE1MyAyMTEuODcxIDE0MS4xNTZMMTg3LjM0OSAxNDEuMTY3QzE4Ny4zMyAxNDEuMTU5IDE4NS4xOTQgMTM1LjE0MiAxODUuMTkxIDEzNS4xNUgyMTMuOTdaIiBmaWxsPSJ3aGl0ZSIvPgo8cGF0aCBmaWxsLXJ1bGU9ImV2ZW5vZGQiIGNsaXAtcnVsZT0iZXZlbm9kZCIgZD0iTTk0LjAxOTUgMTM1LjE0N0gxMzkuMzUxQzE0MS40MTggMTM2Ljg3NCAxNDMuMjg5IDEzOS4wMDEgMTQ0Ljc1NCAxNDEuMTU2QzE0NC44MzggMTQxLjE1MyA5NC4wMjIzIDE0MS4xNTkgOTQuMDIyMyAxNDEuMTU2Qzk0LjAyMjMgMTQxLjE1MyA5NC4wMTk1IDEzNS4xNTYgOTQuMDE5NSAxMzUuMTQ3WiIgZmlsbD0id2hpdGUiLz4KPHBhdGggZmlsbC1ydWxlPSJldmVub2RkIiBjbGlwLXJ1bGU9ImV2ZW5vZGQiIGQ9Ik02NC45MzIzIDE0MS4xNTZWMTM1LjE0N0g0Ny4zNzExQzQ3LjM3MTEgMTM1LjE0NyA0Ny4zNzY3IDE0MS4xNTMgNDcuMzcxMSAxNDEuMTUzQzQ3LjM2ODMgMTQxLjE1MyA2NC45MjM5IDE0MS4xNTYgNjQuOTMyMyAxNDEuMTU2WiIgZmlsbD0id2hpdGUiLz4KPHBhdGggZmlsbC1ydWxlPSJldmVub2RkIiBjbGlwLXJ1bGU9ImV2ZW5vZGQiIGQ9Ik0yMTcuNDQ3IDE1Mi40ODNIMjM0LjY2MlYxNDYuNDc0SDIxNy40NDdWMTUyLjQ4M1oiIGZpbGw9IndoaXRlIi8+CjxwYXRoIGZpbGwtcnVsZT0iZXZlbm9kZCIgY2xpcC1ydWxlPSJldmVub2RkIiBkPSJNMTY0LjQ0MSAxNTIuNDhIMTgxLjc0M1YxNDYuNDc0SDE2NC40NDFWMTUyLjQ4WiIgZmlsbD0id2hpdGUiLz4KPHBhdGggZmlsbC1ydWxlPSJldmVub2RkIiBjbGlwLXJ1bGU9ImV2ZW5vZGQiIGQ9Ik0yMDcuODQ2IDE1Mi41MTFDMjA3Ljg1MSAxNTIuNDgzIDIwOS45NyAxNDYuNDY5IDIxMC4wMDEgMTQ2LjQ3NEgxODkuMTU1QzE4OS4xMTggMTQ2LjQ3MiAxOTEuMjkzIDE1Mi40ODMgMTkxLjI5MyAxNTIuNDgzQzE5MS4yOTMgMTUyLjQ4MyAyMDcuODQgMTUyLjUzNyAyMDcuODQ2IDE1Mi41MTFaIiBmaWxsPSJ3aGl0ZSIvPgo8cGF0aCBmaWxsLXJ1bGU9ImV2ZW5vZGQiIGNsaXAtcnVsZT0iZXZlbm9kZCIgZD0iTTk0LjAyMjcgMTUyLjQ4Qzk0LjAyMjcgMTUyLjUwNiA5NC4wMTk5IDE0Ni40NzQgOTQuMDIyNyAxNDYuNDc0SDExMS44NDZDMTExLjg0NiAxNDYuNDc0IDExMS44NiAxNTIuNDgzIDExMS44NDYgMTUyLjQ4M0MxMTEuODI5IDE1Mi40ODMgOTQuMDIyNyAxNTIuNDc4IDk0LjAyMjcgMTUyLjQ4WiIgZmlsbD0id2hpdGUiLz4KPHBhdGggZmlsbC1ydWxlPSJldmVub2RkIiBjbGlwLXJ1bGU9ImV2ZW5vZGQiIGQ9Ik0xNDcuMjU0IDE0Ni40NzRDMTQ4LjExNiAxNDguMjgzIDE0OC4yMDQgMTUwLjQ0MSAxNDguMzc1IDE1Mi41MDlIMTI5LjQ5VjE0Ni40NzRIMTQ3LjI1NFoiIGZpbGw9IndoaXRlIi8+CjxwYXRoIGZpbGwtcnVsZT0iZXZlbm9kZCIgY2xpcC1ydWxlPSJldmVub2RkIiBkPSJNNDcuMzcxMSAxNTIuNDhINjQuOTMyM1YxNDYuNDc0SDQ3LjM3MTFWMTUyLjQ4WiIgZmlsbD0id2hpdGUiLz4KPHBhdGggZmlsbC1ydWxlPSJldmVub2RkIiBjbGlwLXJ1bGU9ImV2ZW5vZGQiIGQ9Ik0yMTcuNDQ3IDE2My41NzdIMjQ2LjI0NlYxNTcuNTY4SDIxNy40NDdWMTYzLjU3N1oiIGZpbGw9IndoaXRlIi8+CjxwYXRoIGZpbGwtcnVsZT0iZXZlbm9kZCIgY2xpcC1ydWxlPSJldmVub2RkIiBkPSJNMTUyLjkxNiAxNjMuNTc3SDE4MS43NDJWMTU3LjU2OEgxNTIuOTE2VjE2My41NzdaIiBmaWxsPSJ3aGl0ZSIvPgo8cGF0aCBmaWxsLXJ1bGU9ImV2ZW5vZGQiIGNsaXAtcnVsZT0iZXZlbm9kZCIgZD0iTTIwMy45NzIgMTYzLjU3N0gxOTUuMThMMTkzLjA3IDE1Ny41NjhIMjA2LjAwNkwyMDMuOTcyIDE2My41NzdaIiBmaWxsPSJ3aGl0ZSIvPgo8cGF0aCBmaWxsLXJ1bGU9ImV2ZW5vZGQiIGNsaXAtcnVsZT0iZXZlbm9kZCIgZD0iTTM1LjkzMTcgMTU3LjU2OFYxNjMuNTc0SDc2LjgzNDZDNzYuODUxNSAxNjMuNTg1IDc2LjgxNDkgMTU3LjU3MSA3Ni44MzQ2IDE1Ny41NzFDNzYuODUxNSAxNTcuNTcxIDM1Ljg4NjYgMTU3LjU2OCAzNS45MzE3IDE1Ny41NjhaIiBmaWxsPSJ3aGl0ZSIvPgo8cGF0aCBmaWxsLXJ1bGU9ImV2ZW5vZGQiIGNsaXAtcnVsZT0iZXZlbm9kZCIgZD0iTTE0Ny42MjcgMTU3LjU2OEMxNDcuMTk2IDE1OS41NTEgMTQ2LjgwMiAxNjEuOTY1IDE0NS4zNTQgMTYzLjU3N0wxNDQuODEzIDE2My41NzRIODIuMTc5N1YxNTcuNTY4SDE0Ny42MjdaIiBmaWxsPSJ3aGl0ZSIvPgo8cGF0aCBmaWxsLXJ1bGU9ImV2ZW5vZGQiIGNsaXAtcnVsZT0iZXZlbm9kZCIgZD0iTTE5OS45ODYgMTc0LjkxNUgxOTkuMTc4TDE5Ny4xMjEgMTY4Ljg5MkgyMDIuMDk2TDE5OS45ODYgMTc0LjkxNVoiIGZpbGw9IndoaXRlIi8+CjxwYXRoIGZpbGwtcnVsZT0iZXZlbm9kZCIgY2xpcC1ydWxlPSJldmVub2RkIiBkPSJNMjE3LjQ0NyAxNzQuOTI5SDI0Ni4yNDZWMTY4Ljg5MkgyMTcuNDQ3VjE3NC45MjlaIiBmaWxsPSJ3aGl0ZSIvPgo8cGF0aCBmaWxsLXJ1bGU9ImV2ZW5vZGQiIGNsaXAtcnVsZT0iZXZlbm9kZCIgZD0iTTgyLjE2OTkgMTc0LjkxNVYxNjguOTA0QzgyLjE2OTkgMTY4LjkwNCAxNDEuMjYyIDE2OC45MTIgMTQxLjQzMSAxNjguOTEyQzEzNy40NjIgMTcyLjcwNCAxMzIuMDIgMTc0Ljg0NSAxMjYuMTU3IDE3NC45MjlMODIuMTc4NCAxNzQuOTE4TDgyLjE2OTkgMTc0LjkxNVoiIGZpbGw9IndoaXRlIi8+CjxwYXRoIGZpbGwtcnVsZT0iZXZlbm9kZCIgY2xpcC1ydWxlPSJldmVub2RkIiBkPSJNMTUyLjkxNiAxNzQuOTI5SDE4MS43NDJWMTY4Ljg5MkgxNTIuOTE2VjE3NC45MjlaIiBmaWxsPSJ3aGl0ZSIvPgo8cGF0aCBmaWxsLXJ1bGU9ImV2ZW5vZGQiIGNsaXAtcnVsZT0iZXZlbm9kZCIgZD0iTTc2LjgzNDggMTY4LjkyQzc2LjgzNDggMTY4LjkyIDc2LjgxNTEgMTc0LjkxNSA3Ni44MzQ4IDE3NC45MTVDNzYuODUxNyAxNzQuOTE1IDM1Ljk0NTkgMTc0Ljk0IDM1LjkzMTkgMTc0LjkyNkMzNS45MjM0IDE3NC45MTUgMzUuOTQzMSAxNjguOTA0IDM1LjkzMTkgMTY4LjkwNEMzNS45MjM0IDE2OC45MDQgNzYuODE1MSAxNjguOTQgNzYuODM0OCAxNjguOTJaIiBmaWxsPSJ3aGl0ZSIvPgo8cGF0aCBmaWxsLXJ1bGU9ImV2ZW5vZGQiIGNsaXAtcnVsZT0iZXZlbm9kZCIgZD0iTTI1Ni4xOTYgMTYyLjczMUMyNTcuMyAxNjIuNzMxIDI1OC4zNzkgMTYzLjAxMyAyNTkuNDM2IDE2My41ODVDMjYwLjQ4NiAxNjQuMTQ4IDI2MS4zMDkgMTY0Ljk2MyAyNjEuODk1IDE2Ni4wMTlDMjYyLjQ4NCAxNjcuMDc1IDI2Mi43NzcgMTY4LjE3NyAyNjIuNzc3IDE2OS4zMjNDMjYyLjc3NyAxNzAuNDU2IDI2Mi40ODkgMTcxLjU1MSAyNjEuOTA5IDE3Mi41OTdDMjYxLjMyOSAxNzMuNjQ1IDI2MC41MiAxNzQuNDU5IDI1OS40NzIgMTc1LjAzNkMyNTguNDI3IDE3NS42MTYgMjU3LjMzNCAxNzUuOTA3IDI1Ni4xOTYgMTc1LjkwN0MyNTUuMDU1IDE3NS45MDcgMjUzLjk2MiAxNzUuNjE2IDI1Mi45MTcgMTc1LjAzNkMyNTEuODY5IDE3NC40NTkgMjUxLjA1OCAxNzMuNjQ1IDI1MC40NzUgMTcyLjU5N0MyNDkuODk1IDE3MS41NTEgMjQ5LjYwMiAxNzAuNDU2IDI0OS42MDIgMTY5LjMyM0MyNDkuNjAyIDE2OC4xNzcgMjQ5Ljg5NyAxNjcuMDc1IDI1MC40ODkgMTY2LjAxOUMyNTEuMDggMTY0Ljk2MyAyNTEuOTAzIDE2NC4xNDggMjUyLjk1NCAxNjMuNTg1QzI1NC4wMSAxNjMuMDEzIDI1NS4wODkgMTYyLjczMSAyNTYuMTk2IDE2Mi43MzFaTTI1Ni4xOTYgMTYzLjgyMkMyNTUuMjY5IDE2My44MjIgMjU0LjM2OCAxNjQuMDYxIDI1My40OTIgMTY0LjUzNEMyNTIuNjE2IDE2NS4wMDggMjUxLjkzMSAxNjUuNjg2IDI1MS40MzUgMTY2LjU2OEMyNTAuOTQgMTY3LjQ1IDI1MC42OTUgMTY4LjM2OCAyNTAuNjk1IDE2OS4zMjNDMjUwLjY5NSAxNzAuMjczIDI1MC45MzcgMTcxLjE4IDI1MS40MjQgMTcyLjA1QzI1MS45MDkgMTcyLjkyMSAyNTIuNTg4IDE3My41OTkgMjUzLjQ2MSAxNzQuMDg3QzI1NC4zMzQgMTc0LjU3MSAyNTUuMjQ3IDE3NC44MTYgMjU2LjE5NiAxNzQuODE2QzI1Ny4xNDMgMTc0LjgxNiAyNTguMDU1IDE3NC41NzEgMjU4LjkyOSAxNzQuMDg3QzI1OS44MDIgMTczLjU5OSAyNjAuNDgxIDE3Mi45MjEgMjYwLjk2MyAxNzIuMDVDMjYxLjQ0NyAxNzEuMTggMjYxLjY4NyAxNzAuMjczIDI2MS42ODcgMTY5LjMyM0MyNjEuNjg3IDE2OC4zNjggMjYxLjQzOSAxNjcuNDUgMjYwLjk0OCAxNjYuNTY4QzI2MC40NTUgMTY1LjY4NiAyNTkuNzcxIDE2NS4wMDggMjU4Ljg5MiAxNjQuNTM0QzI1OC4wMTMgMTY0LjA2MSAyNTcuMTE1IDE2My44MjIgMjU2LjE5NiAxNjMuODIyWk0yNTMuMzAzIDE3Mi45NTdWMTY1Ljg3OEgyNTUuNzRDMjU2LjU3NCAxNjUuODc4IDI1Ny4xNzYgMTY1Ljk0MyAyNTcuNTQ4IDE2Ni4wNzVDMjU3LjkyMyAxNjYuMjA1IDI1OC4yMTkgMTY2LjQzMyAyNTguNDQxIDE2Ni43NkMyNTguNjY0IDE2Ny4wODQgMjU4Ljc3NCAxNjcuNDMgMjU4Ljc3NCAxNjcuNzk2QzI1OC43NzQgMTY4LjMxMiAyNTguNTg4IDE2OC43NjUgMjU4LjIxNiAxNjkuMTQ2QzI1Ny44NDcgMTY5LjUzMiAyNTcuMzU0IDE2OS43NDYgMjU2Ljc0MyAxNjkuNzk0QzI1Ni45OTEgMTY5Ljg5OCAyNTcuMTkzIDE3MC4wMjIgMjU3LjM0MyAxNzAuMTY4QzI1Ny42MyAxNzAuNDQ0IDI1Ny45NzkgMTcwLjkxMiAyNTguMzkzIDE3MS41NzFMMjU5LjI1NSAxNzIuOTU3SDI1Ny44NjdMMjU3LjIzNiAxNzEuODQyQzI1Ni43NDMgMTcwLjk2MyAyNTYuMzQgMTcwLjQxMyAyNTYuMDM2IDE3MC4xOTFDMjU1LjgyNyAxNzAuMDMgMjU1LjUyMyAxNjkuOTUxIDI1NS4xMiAxNjkuOTU0SDI1NC40NDdWMTcyLjk1N0gyNTMuMzAzWk0yNTQuNDQ3IDE2OC45NzFIMjU1LjgzNkMyNTYuNSAxNjguOTcxIDI1Ni45NTQgMTY4Ljg3MyAyNTcuMTkzIDE2OC42NzVDMjU3LjQzNiAxNjguNDc4IDI1Ny41NTcgMTY4LjIxNiAyNTcuNTU3IDE2Ny44OTVDMjU3LjU1NyAxNjcuNjg3IDI1Ny40OTggMTY3LjQ5OCAyNTcuMzgyIDE2Ny4zMzRDMjU3LjI2NyAxNjcuMTY4IDI1Ny4xMDYgMTY3LjA0NCAyNTYuOSAxNjYuOTY1QzI1Ni42OTIgMTY2Ljg4NCAyNTYuMzA5IDE2Ni44NDQgMjU1Ljc0OCAxNjYuODQ0SDI1NC40NDdWMTY4Ljk3MVoiIGZpbGw9IndoaXRlIi8+CjxwYXRoIGZpbGwtcnVsZT0iZXZlbm9kZCIgY2xpcC1ydWxlPSJldmVub2RkIiBkPSJNMzAwLjgwOSAyMjIuOTkzSDYwMC4wNTZWMzcuOTcxOEgzMDAuODA5VjIyMi45OTNaIiBmaWxsPSIjMDlBRjA1Ii8+CjxwYXRoIGZpbGwtcnVsZT0iZXZlbm9kZCIgY2xpcC1ydWxlPSJldmVub2RkIiBkPSJNMzUyLjM2OSAxNjkuNjMzVjg2LjkwMDRIMzc1LjIxNUM0MDQuMzYgODYuOTAwNCA0MTguOTUyIDEwMC4zMzIgNDE4Ljk1MiAxMjcuMjMyQzQxOC45NTIgMTM5Ljk5MyA0MTQuODk1IDE1MC4yNTUgNDA2LjgwMiAxNTguMDEzQzM5OC43MDkgMTY1Ljc1MSAzODcuODc4IDE2OS42MzMgMzc0LjI4OCAxNjkuNjMzSDM1Mi4zNjlaTTM2Mi4wNiA5NS42NjQxVjE2MC44NjlIMzc0LjQwN0MzODUuMjU4IDE2MC44NjkgMzkzLjY4NiAxNTcuOTU0IDM5OS43MzEgMTUyLjE0NUM0MDUuNzggMTQ2LjMzNCA0MDguNzkxIDEzOC4xMDIgNDA4Ljc5MSAxMjcuNDQ4QzQwOC43OTEgMTA2LjI1OSAzOTcuNTI2IDk1LjY2NDEgMzc0Ljk3OCA5NS42NjQxSDM2Mi4wNlpNNDM1LjIyIDE2OS42MzNWODYuOTAwNEg0NTguNzUzQzQ2NS45MDMgODYuOTAwNCA0NzEuNTkzIDg4LjY1MjYgNDc1Ljc2OCA5Mi4xNEM0NzkuOTYzIDk1LjY0NDQgNDgyLjA3IDEwMC4yMTQgNDgyLjA3IDEwNS44MjVDNDgyLjA3IDExMC41MTMgNDgwLjc5MSAxMTQuNTg5IDQ3OC4yNSAxMTguMDU0QzQ3NS43MDkgMTIxLjUyMSA0NzIuMjI0IDEyMy45ODMgNDY3Ljc1NCAxMjUuNDRWMTI1LjY3N0M0NzMuMzI2IDEyNi4zMjcgNDc3Ljc5NiAxMjguNDM0IDQ4MS4xNDYgMTMxLjk3OEM0ODQuNDkyIDEzNS41NDIgNDg2LjE2NiAxNDAuMTcgNDg2LjE2NiAxNDUuODYzQzQ4Ni4xNjYgMTUyLjkzMSA0ODMuNjI1IDE1OC42NjQgNDc4LjU0NiAxNjMuMDU1QzQ3My40NjQgMTY3LjQ0NCA0NjcuMDY0IDE2OS42MzMgNDU5LjMyNSAxNjkuNjMzSDQzNS4yMlpNNDQ0LjkwOCA5NS42NjQxVjEyMi4zODlINDU0LjgzNUM0NjAuMTMxIDEyMi4zODkgNDY0LjMwNiAxMjEuMTA3IDQ2Ny4zNTkgMTE4LjU0N0M0NzAuMzkzIDExNS45ODYgNDcxLjkwOSAxMTIuMzgzIDQ3MS45MDkgMTA3LjcxNUM0NzEuOTA5IDk5LjY4MTIgNDY2LjYzIDk1LjY2NDEgNDU2LjAzNSA5NS42NjQxSDQ0NC45MDhaTTQ0NC45MDggMTMxLjA5MVYxNjAuODY5SDQ1OC4wNjNDNDYzLjc1NiAxNjAuODY5IDQ2OC4xNjggMTU5LjUwOSA0NzEuMjk4IDE1Ni44MzNDNDc0LjQ1IDE1NC4xMzQgNDc2LjAwNSAxNTAuNDMgNDc2LjAwNSAxNDUuNzQ1QzQ3Ni4wMDUgMTM1Ljk3NSA0NjkuMzQ4IDEzMS4wOTEgNDU2LjAzNSAxMzEuMDkxSDQ0NC45MDhaTTU0Ny40OTIgMTY5LjYzM0g0OTcuNjI4VjE2MS4yMDJMNTIxLjc1MyAxMzcuMDRDNTI3Ljg5NyAxMzAuODc3IDUzMi4zMDggMTI1Ljc1NSA1MzQuOTI4IDEyMS42NTlDNTM3LjU2NSAxMTcuNTY0IDUzOC44ODYgMTEzLjE5MiA1MzguODg2IDEwOC41MjRDNTM4Ljg4NiAxMDMuNzU3IDUzNy41MjUgMTAwLjA3NiA1MzQuNzkgOTcuNDU1N0M1MzIuMDUyIDk0LjgzNTkgNTI4LjE3MyA5My41MzczIDUyMy4xMyA5My41MzczQzUxNS43NDQgOTMuNTM3MyA1MDguNjc2IDk2LjY4NjcgNTAxLjkwMiAxMDIuOTg4VjkzLjA2NEM1MDguMzYxIDg4LjAyMTYgNTE1Ljg4MiA4NS41MDMyIDUyNC40NjkgODUuNTAzMkM1MzEuODU1IDg1LjUwMzIgNTM3LjY0NCA4Ny41MTE3IDU0MS44NzggOTEuNTA5QzU0Ni4xMTIgOTUuNTA2NCA1NDguMjM4IDEwMC44ODQgNTQ4LjIzOCAxMDcuNjE3QzU0OC4yMzggMTEyLjkxNSA1NDYuNzYyIDExOC4wOTMgNTQzLjg0NyAxMjMuMTU1QzU0MC45MTQgMTI4LjIxNyA1MzUuNjc1IDEzNC40OTkgNTI4LjA5NCAxNDIuMDAxTDUwOC45OTIgMTYwLjg2OVYxNjEuMDg2SDU0Ny40OTJWMTY5LjYzM1oiIGZpbGw9IndoaXRlIi8+CjxwYXRoIGZpbGwtcnVsZT0iZXZlbm9kZCIgY2xpcC1ydWxlPSJldmVub2RkIiBkPSJNNTU3Ljc2OCAxNjMuMjU4QzU1OC44NzMgMTYzLjI1OCA1NTkuOTUyIDE2My41NDMgNTYxLjAwNSAxNjQuMTEyQzU2Mi4wNTkgMTY0LjY3OCA1NjIuODgxIDE2NS40ODkgNTYzLjQ2NyAxNjYuNTQ2QzU2NC4wNTMgMTY3LjYwMiA1NjQuMzQ5IDE2OC43MDYgNTY0LjM0OSAxNjkuODVDNTY0LjM0OSAxNzAuOTg1IDU2NC4wNTkgMTcyLjA3OCA1NjMuNDc5IDE3My4xMjNDNTYyLjkwMSAxNzQuMTcxIDU2Mi4wOSAxNzQuOTg1IDU2MS4wNDUgMTc1LjU2M0M1NjAgMTc2LjE0NiA1NTguOTA3IDE3Ni40MzMgNTU3Ljc2OCAxNzYuNDMzQzU1Ni42MjggMTc2LjQzMyA1NTUuNTM1IDE3Ni4xNDYgNTU0LjQ4NyAxNzUuNTYzQzU1My40NDIgMTc0Ljk4NSA1NTIuNjI3IDE3NC4xNzEgNTUyLjA0NyAxNzMuMTIzQzU1MS40NjcgMTcyLjA3OCA1NTEuMTc0IDE3MC45ODUgNTUxLjE3NCAxNjkuODVDNTUxLjE3NCAxNjguNzA2IDU1MS40NyAxNjcuNjAyIDU1Mi4wNTggMTY2LjU0NkM1NTIuNjUzIDE2NS40ODkgNTUzLjQ3NSAxNjQuNjc4IDU1NC41MjYgMTY0LjExMkM1NTUuNTggMTYzLjU0MyA1NTYuNjU5IDE2My4yNTggNTU3Ljc2OCAxNjMuMjU4Wk01NTcuNzY4IDE2NC4zNDhDNTU2Ljg0MiAxNjQuMzQ4IDU1NS45MzcgMTY0LjU4OCA1NTUuMDYxIDE2NS4wNjFDNTU0LjE4NSAxNjUuNTM0IDU1My41MDEgMTY2LjIxMyA1NTMuMDA4IDE2Ny4wOThDNTUyLjUxMiAxNjcuOTggNTUyLjI2NCAxNjguODk1IDU1Mi4yNjQgMTY5Ljg1QzU1Mi4yNjQgMTcwLjc5OSA1NTIuNTA5IDE3MS43MDkgNTUyLjk5NCAxNzIuNThDNTUzLjQ4MSAxNzMuNDQ3IDU1NC4xNiAxNzQuMTI5IDU1NS4wMzMgMTc0LjYxNEM1NTUuOTA2IDE3NS4wOTggNTU2LjgxNiAxNzUuMzQzIDU1Ny43NjggMTc1LjM0M0M1NTguNzE1IDE3NS4zNDMgNTU5LjYyOCAxNzUuMDk4IDU2MC41MDEgMTc0LjYxNEM1NjEuMzcxIDE3NC4xMjkgNTYyLjA1MyAxNzMuNDQ3IDU2Mi41MzUgMTcyLjU4QzU2My4wMTcgMTcxLjcwOSA1NjMuMjU5IDE3MC43OTkgNTYzLjI1OSAxNjkuODVDNTYzLjI1OSAxNjguODk1IDU2My4wMTEgMTY3Ljk4IDU2Mi41MjEgMTY3LjA5OEM1NjIuMDI4IDE2Ni4yMTMgNTYxLjM0MyAxNjUuNTM0IDU2MC40NjQgMTY1LjA2MUM1NTkuNTg1IDE2NC41ODggNTU4LjY4NyAxNjQuMzQ4IDU1Ny43NjggMTY0LjM0OFpNNTU0Ljg3NSAxNzMuNDg0VjE2Ni40MDVINTU3LjMxMkM1NTguMTQ2IDE2Ni40MDUgNTU4Ljc0OSAxNjYuNDcgNTU5LjEyMSAxNjYuNjAyQzU1OS40OTUgMTY2LjczMiA1NTkuNzkxIDE2Ni45NiA1NjAuMDE0IDE2Ny4yODdDNTYwLjIzMyAxNjcuNjEgNTYwLjM0NiAxNjcuOTU3IDU2MC4zNDYgMTY4LjMyM0M1NjAuMzQ2IDE2OC44MzkgNTYwLjE2IDE2OS4yOTIgNTU5Ljc4OCAxNjkuNjczQzU1OS40MTkgMTcwLjA1OCA1NTguOTI2IDE3MC4yNzMgNTU4LjMxMiAxNzAuMzJDNTU4LjU2MyAxNzAuNDI1IDU1OC43NjYgMTcwLjU0OSA1NTguOTE1IDE3MC42OTVDNTU5LjE5OSAxNzAuOTcxIDU1OS41NDkgMTcxLjQ0MiA1NTkuOTYzIDE3Mi4wOThMNTYwLjgyOCAxNzMuNDg0SDU1OS40MzlMNTU4LjgwOCAxNzIuMzcxQzU1OC4zMTIgMTcxLjQ5IDU1Ny45MTIgMTcwLjk0IDU1Ny42MDggMTcwLjcyQzU1Ny4zOTkgMTcwLjU1NyA1NTcuMDk1IDE3MC40NzggNTU2LjY5MiAxNzAuNDgxSDU1Ni4wMTlWMTczLjQ4NEg1NTQuODc1Wk01NTYuMDE5IDE2OS40OThINTU3LjQwOEM1NTguMDczIDE2OS40OTggNTU4LjUyMyAxNjkuMzk5IDU1OC43NjYgMTY5LjIwMkM1NTkuMDA4IDE2OS4wMDUgNTU5LjEyOSAxNjguNzQzIDU1OS4xMjkgMTY4LjQyMkM1NTkuMTI5IDE2OC4yMTMgNTU5LjA3IDE2OC4wMjUgNTU4Ljk1NCAxNjcuODYxQzU1OC44MzYgMTY3LjY5NSA1NTguNjc2IDE2Ny41NzQgNTU4LjQ3IDE2Ny40OTJDNTU4LjI2MSAxNjcuNDEzIDU1Ny44ODEgMTY3LjM3MSA1NTcuMzIxIDE2Ny4zNzFINTU2LjAxOVYxNjkuNDk4WiIgZmlsbD0id2hpdGUiLz4KPC9nPgo8ZGVmcz4KPGNsaXBQYXRoIGlkPSJjbGlwMCI+CjxyZWN0IHdpZHRoPSI2MDAiIGhlaWdodD0iMTg2LjA1OCIgZmlsbD0id2hpdGUiIHRyYW5zZm9ybT0idHJhbnNsYXRlKDAgMzgpIi8+CjwvY2xpcFBhdGg+CjwvZGVmcz4KPC9zdmc+Cg==';
    const icons = { db2: LOGO, db2i: LOGO };

    // The fields of each form, in order. `advanced` ones are under a fold.
    const FIELDS = {
      db2: [
        { name: 'host', label: 'Host', required: true },
        { name: 'port', label: 'Port', helperText: '50000, or the TLS port' },
        { name: 'database', label: 'Database', required: true },
        { name: 'schema', label: 'Schema', helperText: 'Default schema; dbt builds models here' },
        { name: 'username', label: 'Username' },
        { name: 'password', label: 'Password', type: 'password' },
        { name: 'ssl', label: 'Use TLS (SSL)', checkbox: true },
        { name: 'sslServerCertificate', label: 'Server CA certificate (path)', advanced: true },
        { name: 'extraOptions', label: 'Extra CLI options', helperText: 'KEY=value;KEY=value', advanced: true },
        { name: 'schemaFilter', label: 'Schemas to show', helperText: 'Comma-separated; empty shows all but system schemas', advanced: true },
        { name: 'pythonPath', label: 'Python executable', helperText: 'Empty: the Python of your dbt install', advanced: true },
      ],
      db2i: [
        { name: 'host', label: 'System (host)', required: true },
        { name: 'database', label: 'Database (RDB name)', helperText: 'Optional' },
        { name: 'schema', label: 'Default library (schema)', helperText: 'dbt builds models here' },
        { name: 'username', label: 'User profile' },
        { name: 'password', label: 'Password', type: 'password' },
        { name: 'odbcDriver', label: 'ODBC driver', advanced: true, helperText: 'As installed with IBM i Access Client Solutions' },
        { name: 'schemaFilter', label: 'Libraries to show', helperText: 'Comma-separated; empty shows all but Q* and SYS*', advanced: true },
        { name: 'pythonPath', label: 'Python executable', helperText: 'Empty: the Python of your dbt install', advanced: true },
      ],
    };

    const EMPTY = {
      db2: {
        host: 'localhost',
        port: 50000,
        database: '',
        schema: '',
        username: '',
        password: '',
        ssl: false,
        sslServerCertificate: '',
        extraOptions: '',
        schemaFilter: '',
        pythonPath: '',
      },
      db2i: {
        host: '',
        database: '',
        schema: '',
        username: '',
        password: '',
        odbcDriver: 'IBM i Access ODBC Driver',
        schemaFilter: '',
        pythonPath: '',
      },
    };

    const TITLES = {
      db2: 'IBM Db2 Connection',
      db2i: 'IBM Db2 for i Connection',
    };

    const makeForm = (type) => {
      const DbForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
        const navigate = Router.useNavigate();
        const saved = (connection || duplicateFrom || {}).connection;
        const [form, setForm] = React.useState(() => ({
          type,
          ...EMPTY[type],
          ...(saved && saved.type === type ? saved : {}),
          // A copy starts without a name.
          name: connection ? connection.connection.name : suggestedName || '',
        }));
        const [status, setStatus] = React.useState(null);
        const [showAdvanced, setShowAdvanced] = React.useState(false);

        // Studio's keystore, where dbt reads the login (db-user-<name>,
        // db-password-<name>). Missing on Studio builds without it.
        const secure = typeof studio.useSecureStorage === 'function' ? studio.useSecureStorage() : null;
        const [isStoring, setIsStoring] = React.useState(false);
        const { data: existing = [] } = studio.useGetConnections();
        const { validateName } = studio.useConnectionNameValidation(
          existing,
          connection && connection.id,
        );
        const nameCheck = validateName(form.name);

        const done = (message) => ({
          onSuccess: () => navigate('/app/connections'),
          onError: (error) =>
            setStatus({
              severity: 'error',
              text: `${message}: ${(error && error.message) || error}`,
            }),
        });
        const { mutate: create, isLoading: isCreating } =
          studio.useConfigureConnection(done('Could not save'));
        const { mutate: update, isLoading: isUpdating } =
          studio.useUpdateConnection(done('Could not update'));
        const { mutate: test, isLoading: isTesting } = studio.useTestConnection({
          onSuccess: (ok) =>
            setStatus(
              ok === true
                ? { severity: 'success', text: 'Connected.' }
                : { severity: 'error', text: 'Db2 did not answer.' },
            ),
          onError: (error) =>
            setStatus({
              severity: 'error',
              text: `Test failed: ${(error && error.message) || error}`,
            }),
        });

        const set = (field) => (event) => {
          const { type: inputType, checked, value } = event.target;
          setStatus(null);
          setForm((previous) => ({
            ...previous,
            [field]: inputType === 'checkbox' ? checked : value,
          }));
        };

        // Db2 folds unquoted names to upper case, and so do its catalogs.
        const toSave = () => ({
          ...form,
          type,
          ...(type === 'db2' ? { port: Number(form.port) || 50000 } : {}),
          schema: (form.schema || '').trim().toUpperCase(),
        });

        const save = async (event) => {
          if (event && event.preventDefault) event.preventDefault();
          if (!nameCheck.isValid) {
            setStatus({ severity: 'error', text: nameCheck.message });
            return;
          }
          const toStore = toSave();
          // Put the login where Studio reads it before a dbt or Rosetta command,
          // as Studio's own forms do on save.
          setIsStoring(true);
          try {
            await storeLogin(secure, toStore);
          } catch (error) {
            setStatus({ severity: 'error', text: `Could not store the login for dbt: ${(error && error.message) || error}` });
            return;
          } finally {
            setIsStoring(false);
          }
          if (connection) {
            update({ connection: { id: connection.id, connection: toStore } });
          } else {
            create({ connection: toStore });
          }
        };

        const renderField = (spec) => {
          if (spec.checkbox) {
            return h(Mui.FormControlLabel, {
              key: spec.name,
              label: spec.label,
              control: h(Mui.Checkbox, {
                checked: Boolean(form[spec.name]),
                onChange: set(spec.name),
              }),
            });
          }
          return h(Mui.TextField, {
            key: spec.name,
            label: spec.label,
            value: form[spec.name] == null ? '' : form[spec.name],
            onChange: set(spec.name),
            size: 'small',
            type: spec.type,
            required: spec.required,
            helperText: spec.helperText,
          });
        };

        const required = FIELDS[type].every(
          (spec) => !spec.required || String(form[spec.name] || '').trim(),
        );

        return h(
          Mui.Box,
          { sx: { width: '100%', p: 3 } },
          h(studio.ConnectionHeader, {
            title: TITLES[type],
            imageSource: icons[type],
            onClose: onCancel,
            onSave: save,
            isLoading: isStoring || isCreating || isUpdating,
          }),
          h(
            Mui.Box,
            {
              component: 'form',
              onSubmit: save,
              sx: {
                maxWidth: 500,
                mx: 'auto',
                display: 'flex',
                flexDirection: 'column',
                gap: 2,
              },
            },
            h(Mui.TextField, {
              key: 'name',
              label: 'Connection Name',
              value: form.name,
              onChange: set('name'),
              size: 'small',
              required: true,
              error: Boolean(form.name) && !nameCheck.isValid,
              helperText:
                form.name && !nameCheck.isValid ? nameCheck.message : '',
            }),
            ...FIELDS[type].filter((spec) => !spec.advanced).map(renderField),
            h(
              Mui.Button,
              {
                key: 'advanced-toggle',
                type: 'button',
                size: 'small',
                onClick: () => setShowAdvanced((open) => !open),
                sx: { alignSelf: 'flex-start' },
              },
              showAdvanced ? 'Hide advanced settings' : 'Advanced settings',
            ),
            ...(showAdvanced
              ? FIELDS[type].filter((spec) => spec.advanced).map(renderField)
              : []),
            h(
              Mui.Alert,
              { key: 'driver-note', severity: 'info' },
              type === 'db2'
                ? 'Queries run through the ibm_db driver of the ibm-dbt-db2 adapter. Install it in Settings > dbt Core first.'
                : 'Queries run through pyodbc (from the dbt-db2fori adapter in Settings > dbt Core) and the IBM i Access ODBC Driver, which you install from IBM.',
            ),
            status &&
              h(
                Mui.Alert,
                { key: 'status', severity: status.severity },
                status.text,
              ),
            h(
              Mui.Button,
              {
                key: 'test',
                type: 'button',
                variant: 'contained',
                onClick: () => test(toSave()),
                disabled: isTesting || !required,
                sx: { alignSelf: 'flex-start' },
              },
              isTesting ? 'Testing...' : 'Test Connection',
            ),
          ),
        );
      };
      return DbForm;
    };

    const listDetails = {
      db2: (conn) =>
        `${conn.host}:${conn.port || 50000}/${conn.database || ''}${
          conn.schema ? ` (${conn.schema})` : ''
        }`,
      db2i: (conn) => `${conn.host}${conn.schema ? ` (${conn.schema})` : ''}`,
    };

    return {
      // For the tests.
      internals: { storeLogin },
      activate(api) {
        ['db2', 'db2i'].forEach((type) => {
          api.connections.register({
            descriptor: descriptors[type],
            ui: {
              icon: icons[type],
              accentColor: '#0F62FE',
              Form: makeForm(type),
              listDetails: listDetails[type],
              // Set as db-<field>-<connection name> before dbt and Rosetta
              // run (the user name and password come from the keystore).
              envFields: ['dbname', 'schema'],
            },
          });
        });
      },
    };
  },
);
