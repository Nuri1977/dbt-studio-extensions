// UI half of the CockroachDB extension: the tile, form and icon of a
// CockroachDB connection. A plain script in AMD shape, written without a
// build step so the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.cockroachdb',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js.
    const descriptor = {
      type: 'cockroachdb',
      displayName: 'CockroachDB',
      aliases: ['crdb', 'cockroach'],
      capabilities: { dbt: true },
      sql: { rules: { quote: 'double', folding: 'lower', limit: 'limit' } },
      lineageDialect: 'postgres',
    };

    // The Cockroach Labs mark, as packaged by Simple Icons (CC0).
    const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI+PHRpdGxlPkNvY2tyb2FjaCBMYWJzPC90aXRsZT48cGF0aCBmaWxsPSIjNjkzM0ZGIiBkPSJNMTcuNjQ1IDE2LjE1NWExMy4wMTMgMTMuMDEzIDAgMCAwLTQuNDc5LTEzLjI4NyAxMS42MTcgMTEuNjE3IDAgMCAxIDUuODE1LTEuNTQ2Yy43NzQgMCAxLjU0NS4wNzUgMi4zMDQuMjI2bC4zMi0xLjI4MkExMy4wOTIgMTMuMDkyIDAgMCAwIDE4Ljk4IDAgMTIuOTMgMTIuOTMgMCAwIDAgMTIgMi4wMyAxMi45MzMgMTIuOTMzIDAgMCAwIDUuMDIxIDBDNC4xMzkgMCAzLjI2LjA4OSAyLjM5Ni4yNjZsLjMxOSAxLjI4MmExMS44MyAxMS44MyAwIDAgMSAyLjMwNi0uMjI2IDExLjY0IDExLjY0IDAgMCAxIDUuODE3IDEuNTQ0IDEzLjAxIDEzLjAxIDAgMCAwIC43OTIgMjAuODc3bC4zNzUuMjU3LjM3My0uMjU3YzIuNjI0LTEuODAxIDQuNS00LjUgNS4yNy03LjU4OHptLTYuMzA1IDUuN0ExMS42ODcgMTEuNjg3IDAgMCAxIDcuODI1IDkuNTE5YTEzLjA4IDEzLjA4IDAgMCAwIDIuNDU3IDIuOTc3IDMuMjAyIDMuMjAyIDAgMCAxIDEuMDU4IDIuMzgzem0uNjYxLTkuNjU3YTExLjcxNyAxMS43MTcgMCAwIDEtMi4zNDMtMi4zMTUgMy4yMyAzLjIzIDAgMCAxIDAtMy45MTIgMTEuNjcgMTEuNjcgMCAwIDEgMi4zNDctMi4zMzNjLjkuNjcxIDEuNjk3IDEuNDY4IDIuMzcgMi4zNjZhMy4xOTcgMy4xOTcgMCAwIDEgMCAzLjgzMiAxMS44MTYgMTEuODE2IDAgMCAxLTIuMzc0IDIuMzYyem0uNjU5IDkuNjU3di02Ljk3NmEzLjIwMiAzLjIwMiAwIDAgMSAxLjA2LTIuMzgzIDEzLjAyNiAxMy4wMjYgMCAwIDAgMi40NTUtMi45NzcgMTEuNjk0IDExLjY5NCAwIDAgMS0zLjUxNSAxMi4zMzZaIi8+PC9zdmc+Cg==';

    const SSL_OPTIONS = [
      { value: "disable", label: "disable (no TLS)" },
      { value: "require", label: "require (encrypted, certificate not checked)" },
      { value: "verify-ca", label: "verify-ca (certificate checked)" },
      { value: "verify-full", label: "verify-full (certificate and host name checked)" },
    ];

    const SERVER_FIELDS = [
      {"name": "host", "label": "Host", "required": true, "helperText": "CockroachDB Cloud: <cluster>.<region>.cockroachlabs.cloud. Local node: localhost"},
      {"name": "port", "label": "Port", "helperText": "26257 by default"},
      {"name": "database", "label": "Database", "helperText": "defaultdb on a new cluster"},
      {"name": "username", "label": "User", "required": true, "helperText": "root on a local insecure node; a SQL user on CockroachDB Cloud"},
      {"name": "password", "label": "Password", "type": "password", "helperText": "Empty for root on an insecure node"},
    ];

    const emptyConnection = (name) => ({
      ...{
            "type": "cockroachdb",
            "host": "localhost",
            "port": 26257,
            "database": "defaultdb",
            "schema": "public",
            "username": "root",
            "password": "",
            "sslmode": "disable"
      },
      name: name || '',
    });

    // Puts the login and the env fields where Studio reads them before a dbt
    // or Rosetta command runs (its keystore: db-user-<name>,
    // db-password-<name>, db-<field>-<name>), the way Studio's own forms do
    // on save. An empty value is removed.
    const storeLogin = async (secure, conn) => {
      if (!secure) return;
      const name = conn.name;
      const put = async (value, set, remove) => {
        const text = value == null ? '' : String(value);
        if (text) await set(text, name);
        else if (remove) await remove(name);
      };
      await put(conn.username, secure.setDatabaseUsername, secure.deleteDatabaseUsername);
      await put(conn.password, secure.setDatabasePassword, secure.deleteDatabasePassword);
      if (secure.setConnectionField) {
        const fields = { dbname: conn.database, schema: conn.schema };
        for (const field of Object.keys(fields)) {
          const value = fields[field] == null ? '' : String(fields[field]);
          if (value) await secure.setConnectionField(field, value, name);
          else if (secure.deleteConnectionField) await secure.deleteConnectionField(field, name);
        }
      }
    };

    // What is saved: trimmed text, numbers as numbers, defaults filled in.
    const normalize = (form) => ({
      ...form,
      type: 'cockroachdb',
      host: String(form.host || '').trim(),
      port: Number(form.port) || 26257,
      database: String(form.database || '').trim() || 'defaultdb',
      schema: String(form.schema || '').trim() || 'public',
      username: String(form.username || '').trim(),
      sslmode: form.sslmode || 'disable',
    });

    // Set by activate: how the form asks the main half for schemas.
    let ipc = null;

    // The add / edit form. It gets the same props as Studio's own forms:
    // `connection` when editing, `duplicateFrom` when copying, `onCancel`.
    const CockroachDBForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === "cockroachdb" ? saved : {}),
        // A copy starts without a name.
        name: connection ? connection.connection.name : suggestedName || '',
      }));
      const [status, setStatus] = React.useState(null);
      const [choices, setChoices] = React.useState([]);
      const [listing, setListing] = React.useState(false);
      const [isStoring, setIsStoring] = React.useState(false);

      // Studio's keystore, where dbt reads the login. Missing on Studio
      // builds without it.
      const secure = typeof studio.useSecureStorage === 'function' ? studio.useSecureStorage() : null;
      const { data: existing = [] } = studio.useGetConnections();
      const { validateName } = studio.useConnectionNameValidation(existing, connection && connection.id);
      const nameCheck = validateName(form.name);

      const done = (message) => ({
        onSuccess: () => navigate('/app/connections'),
        onError: (error) => setStatus({ severity: 'error', text: `${message}: ${(error && error.message) || error}` }),
      });
      const { mutate: create, isLoading: isCreating } = studio.useConfigureConnection(done('Could not save'));
      const { mutate: update, isLoading: isUpdating } = studio.useUpdateConnection(done('Could not update'));
      const { mutate: test, isLoading: isTesting } = studio.useTestConnection({
        onSuccess: (ok) =>
          setStatus(
            ok === true
              ? { severity: 'success', text: 'Connected.' }
              : { severity: 'error', text: "CockroachDB did not answer." },
          ),
        onError: (error) => setStatus({ severity: 'error', text: `Test failed: ${(error && error.message) || error}` }),
      });

      const set = (field) => (event) => {
        const { value } = event.target;
        setStatus(null);
        setForm((previous) => ({ ...previous, [field]: value }));
      };
      const toggle = (field) => (event) => {
        const { checked } = event.target;
        setStatus(null);
        setForm((previous) => {
          const next = { ...previous, [field]: checked };
          return next;
        });
      };

      const toSave = () => normalize(form);

      const save = async (event) => {
        if (event && event.preventDefault) event.preventDefault();
        if (!nameCheck.isValid) {
          setStatus({ severity: 'error', text: nameCheck.message });
          return;
        }
        const toStore = toSave();
        // Put the login where Studio reads it before a dbt or Rosetta
        // command, as Studio's own forms do on save.
        setIsStoring(true);
        try {
          await storeLogin(secure, toStore);
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not store the login for dbt: ${(error && error.message) || error}` });
          return;
        } finally {
          setIsStoring(false);
        }
        if (connection) update({ connection: { id: connection.id, connection: toStore } });
        else create({ connection: toStore });
      };

      // Asks the main half for the schemas.
      const listChoices = async () => {
        if (!ipc) return;
        setListing(true);
        setStatus(null);
        try {
          const answer = await ipc.invoke("cockroachdb:list-schemas", toSave());
          if (!answer || !answer.ok) {
            setStatus({ severity: 'error', text: `Could not list schemas: ${(answer && answer.error) || 'no answer'}` });
          } else {
            setChoices(answer.items);
          }
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not list schemas: ${(error && error.message) || error}` });
        } finally {
          setListing(false);
        }
      };

      const renderField = (spec) =>
        h(Mui.TextField, {
          key: spec.name,
          label: spec.label,
          value: form[spec.name] == null ? '' : form[spec.name],
          onChange: set(spec.name),
          size: 'small',
          type: spec.type,
          required: spec.required,
          helperText: spec.helperText,
        });

      const required = SERVER_FIELDS.every((spec) => !spec.required || String(form[spec.name] || '').trim());
      const current = form["schema"];
      const pickerChoices = choices.includes(current) || !current ? choices : [current, ...choices];
      const pickerHelp = "public if empty. Unqualified names look here first, and dbt builds models here";

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: "CockroachDB Connection",
          imageSource: icon,
          onClose: onCancel,
          onSave: save,
          isLoading: isStoring || isCreating || isUpdating,
        }),
        h(
          Mui.Box,
          {
            component: 'form',
            onSubmit: save,
            sx: { maxWidth: 500, mx: 'auto', display: 'flex', flexDirection: 'column', gap: 2 },
          },
          h(Mui.TextField, {
            key: 'name',
            label: 'Connection Name',
            value: form.name,
            onChange: set('name'),
            size: 'small',
            required: true,
            error: Boolean(form.name) && !nameCheck.isValid,
            helperText: form.name && !nameCheck.isValid ? nameCheck.message : '',
          }),
          ...SERVER_FIELDS.map(renderField),
          h(
            Mui.TextField,
            {
              key: "sslmode",
              select: true,
              label: "SSL mode",
              value: form["sslmode"] || "disable",
              onChange: set("sslmode"),
              size: 'small',
              helperText: "CockroachDB Cloud: verify-full. A node started with --insecure: disable",
            },
            ...SSL_OPTIONS.map((option) => h(Mui.MenuItem, { key: option.value, value: option.value }, option.label)),
          ),
          h(
            Mui.Box,
            { key: "schema-row", sx: { display: 'flex', gap: 1, alignItems: 'flex-start' } },
            pickerChoices.length
              ? h(
                  Mui.TextField,
                  {
                    key: "schema",
                    select: true,
                    label: "Schema",
                    value: current || '',
                    onChange: set("schema"),
                    size: 'small',
                    required: false,
                    sx: { flex: 1 },
                    helperText: pickerHelp,
                  },
                  ...pickerChoices.map((item) => h(Mui.MenuItem, { key: item, value: item }, item)),
                )
              : h(Mui.TextField, {
                  key: "schema",
                  label: "Schema",
                  value: current || '',
                  onChange: set("schema"),
                  size: 'small',
                  required: false,
                  sx: { flex: 1 },
                  helperText: pickerHelp,
                }),
            h(
              Mui.Button,
              {
                key: "list-schemas",
                type: 'button',
                size: 'small',
                variant: 'outlined',
                onClick: listChoices,
                disabled: !ipc || listing || !required,
                sx: { mt: 0.5 },
              },
              listing ? 'Listing...' : "List schemas",
            ),
          ),
          h(
            Mui.Alert,
            { key: 'driver-note', severity: 'info' },
            "Studio connects on its own (the driver is inside the extension). dbt uses the dbt-postgres adapter (Settings > dbt Core).",
          ),
          status && h(Mui.Alert, { key: 'status', severity: status.severity }, status.text),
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

    return {
      activate(api) {
        ipc = api.ipc || null;
        // The tile on the add-connection screen, the form, and how the
        // connection shows in lists. Removed again when the extension is
        // disabled.
        api.connections.register({
          descriptor,
          ui: {
            icon,
            accentColor: "#6933FF",
            Form: CockroachDBForm,
            listDetails: (conn) => `${conn.host}:${conn.port || 26257}/${conn.database || 'defaultdb'}`,
            // Set as db-<field>-<connection name> before dbt and Rosetta
            // run (the user name and password come from the keystore).
            envFields: ["dbname", "schema"],
            envFieldValue: (conn, field) => {
              if (field === 'dbname') return conn.database || 'defaultdb';
              if (field === 'schema') return conn.schema || 'public';
              return '';
            },
          },
        });
      },
      deactivate() {
        ipc = null;
      },
      // For the tests.
      internals: { storeLogin, emptyConnection, normalize },
    };
  },
);
