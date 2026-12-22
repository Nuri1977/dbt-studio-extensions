// UI half of the ClickHouse extension: the tile, form and icon of a
// ClickHouse connection. A plain script in AMD shape, written without a
// build step so the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.clickhouse',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js.
    const descriptor = {
      type: 'clickhouse',
      displayName: 'ClickHouse',
      aliases: ['ch'],
      capabilities: { dbt: true },
      sql: { rules: { quote: 'backtick', folding: 'none', limit: 'limit' } },
      lineageDialect: 'clickhouse',
    };

    // ClickHouse's logo, from the ClickHouse repository
    // (github.com/ClickHouse/ClickHouse, website/images/logo-clickhouse.svg),
    // as packaged by devicon (MIT).
    const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAxMjggMTI4Ij48cGF0aCBkPSJNMCAwaDEyOHYxMjhIMHoiIGZpbGw9IiNmOWZmNjkiLz48cGF0aCBkPSJNMjYuNTQgMjMuMjFhLjk0NS45NDUgMCAwIDAtLjkzOC45Mzh2NzkuNjE4YzAgLjUxMS40MjUuOTM3LjkzNy45MzdoNy4xNjhhLjk0NS45NDUgMCAwIDAgLjkzOC0uOTM3VjI0LjE0OGEuOTQ1Ljk0NSAwIDAgMC0uOTM4LS45MzdabTE4LjA4OSAwYS45NDUuOTQ1IDAgMCAwLS45MzguOTM4djc5LjYxOGMwIC41MTEuNDI2LjkzNy45MzguOTM3aDcuMTY4YS45NDkuOTQ5IDAgMCAwIC45NDEtLjkzN1YyNC4xNDhhLjk0OS45NDkgMCAwIDAtLjk0MS0uOTM3Wm0xOC4wOSAwYS45NDUuOTQ1IDAgMCAwLS45MzguOTM4djc5LjYxOGMwIC41MTEuNDI2LjkzNy45MzguOTM3aDcuMTY4YS45NDkuOTQ5IDAgMCAwIC45NDEtLjkzN1YyNC4xNDhhLjk0OS45NDkgMCAwIDAtLjk0MS0uOTM3Wm0xOC4xOCAwYS45NDYuOTQ2IDAgMCAwLS45NDIuOTM4djc5LjYxOGMwIC41MTEuNDI2LjkzNy45NDEuOTM3aDcuMTY1YS45NDkuOTQ5IDAgMCAwIC45NC0uOTM3VjI0LjE0OGEuOTQ5Ljk0OSAwIDAgMC0uOTQtLjkzN1ptMTguMDkgMzEuNzQzYS45NTIuOTUyIDAgMCAwLS45NDIuOTQydjE2LjIxYzAgLjUxMi40My45NDIuOTQxLjk0Mmg3LjE2OGMuNTEyIDAgLjkzOC0uNDMuOTM4LS45NDJ2LTE2LjIxYS45NDkuOTQ5IDAgMCAwLS45MzgtLjk0MlptMCAwIi8+PC9zdmc+Cg==';

    const SERVER_FIELDS = [
      {"name": "host", "label": "Host", "required": true, "helperText": "ClickHouse Cloud: <id>.<region>.clickhouse.cloud. Playground: play.clickhouse.com. Local: localhost"},
      {"name": "port", "label": "Port", "helperText": "The HTTP interface: 8123, or 8443 with HTTPS (Cloud and the playground: 8443 or 443)"},
      {"name": "username", "label": "User", "helperText": "default if empty. Playground: explorer"},
      {"name": "password", "label": "Password", "type": "password", "helperText": "Empty for the playground and a new server"},
    ];

    const emptyConnection = (name) => ({
      ...{
            "type": "clickhouse",
            "host": "localhost",
            "port": 8123,
            "secure": false,
            "trustServerCertificate": false,
            "username": "default",
            "password": "",
            "database": "default"
      },
      name: name || '',
    });

    // Puts the login and the env fields where Studio reads them before a dbt
    // or Rosetta command runs (its keystore: db-user-<name>,
    // db-password-<name>, db-<field>-<name>), the way Studio's own forms do
    // on save. An empty value is removed.
    // ClickHouse has no schemas inside a database: dbname and schema are
    // both the database.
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
        const fields = { dbname: conn.database, schema: conn.database };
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
      type: 'clickhouse',
      host: String(form.host || '').trim(),
      port: Number(form.port) || (form.secure ? 8443 : 8123),
      secure: Boolean(form.secure),
      trustServerCertificate: Boolean(form.secure && form.trustServerCertificate),
      username: String(form.username || '').trim() || 'default',
      database: String(form.database || '').trim() || 'default',
    });

    // Set by activate: how the form asks the main half for databases.
    let ipc = null;

    // The add / edit form. It gets the same props as Studio's own forms:
    // `connection` when editing, `duplicateFrom` when copying, `onCancel`.
    const ClickHouseForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === "clickhouse" ? saved : {}),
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
              : { severity: 'error', text: "ClickHouse did not answer." },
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
          // The default port follows HTTPS: 8123 <-> 8443.
          if (field === 'secure') {
            const port = Number(previous.port);
            if (checked && (!port || port === 8123)) next.port = 8443;
            if (!checked && (!port || port === 8443)) next.port = 8123;
            if (!checked) next.trustServerCertificate = false;
          }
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

      // Asks the main half for the databases.
      const listChoices = async () => {
        if (!ipc) return;
        setListing(true);
        setStatus(null);
        try {
          const answer = await ipc.invoke("clickhouse:list-databases", toSave());
          if (!answer || !answer.ok) {
            setStatus({ severity: 'error', text: `Could not list databases: ${(answer && answer.error) || 'no answer'}` });
          } else {
            setChoices(answer.items);
          }
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not list databases: ${(error && error.message) || error}` });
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
      const current = form["database"];
      const pickerChoices = choices.includes(current) || !current ? choices : [current, ...choices];
      const pickerHelp = "default if empty. Queries run here, and dbt builds models here";

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: "ClickHouse Connection",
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
          h(Mui.FormControlLabel, {
            key: "secure",
            label: "Use HTTPS (TLS)",
            control: h(Mui.Checkbox, { checked: Boolean(form["secure"]), onChange: toggle("secure"), size: 'small' }),
          }),
          form["secure"] &&
            h(Mui.FormControlLabel, {
              key: 'trustServerCertificate',
              label: 'Trust the server certificate (self-signed, not checked)',
              control: h(Mui.Checkbox, {
                checked: Boolean(form.trustServerCertificate),
                onChange: toggle('trustServerCertificate'),
                size: 'small',
              }),
            }),
          h(
            Mui.Box,
            { key: "database-row", sx: { display: 'flex', gap: 1, alignItems: 'flex-start' } },
            pickerChoices.length
              ? h(
                  Mui.TextField,
                  {
                    key: "database",
                    select: true,
                    label: "Database",
                    value: current || '',
                    onChange: set("database"),
                    size: 'small',
                    required: false,
                    sx: { flex: 1 },
                    helperText: pickerHelp,
                  },
                  ...pickerChoices.map((item) => h(Mui.MenuItem, { key: item, value: item }, item)),
                )
              : h(Mui.TextField, {
                  key: "database",
                  label: "Database",
                  value: current || '',
                  onChange: set("database"),
                  size: 'small',
                  required: false,
                  sx: { flex: 1 },
                  helperText: pickerHelp,
                }),
            h(
              Mui.Button,
              {
                key: "list-databases",
                type: 'button',
                size: 'small',
                variant: 'outlined',
                onClick: listChoices,
                disabled: !ipc || listing || !required,
                sx: { mt: 0.5 },
              },
              listing ? 'Listing...' : "List databases",
            ),
          ),
          h(
            Mui.Alert,
            { key: 'driver-note', severity: 'info' },
            "Studio connects on its own over the HTTP interface. dbt also needs the dbt-clickhouse adapter (Settings > dbt Core).",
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
            accentColor: "#C7A100",
            Form: ClickHouseForm,
            listDetails: (conn) =>
              `${conn.secure ? 'https' : 'http'}://${conn.host}:${conn.port || (conn.secure ? 8443 : 8123)}/${conn.database || 'default'}`,
            // Set as db-<field>-<connection name> before dbt and Rosetta
            // run (the user name and password come from the keystore).
            envFields: ["dbname", "schema"],
            envFieldValue: (conn, field) =>
              field === 'dbname' || field === 'schema' ? conn.database || 'default' : '',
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
