// UI half of the YugabyteDB extension: the tile, form and icon of a
// YugabyteDB connection. A plain script in AMD shape, written without a
// build step so the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.yugabytedb',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js.
    const descriptor = {
      type: 'yugabytedb',
      displayName: 'YugabyteDB',
      aliases: ['yugabyte', 'ysql'],
      capabilities: { dbt: true },
      sql: { rules: { quote: 'double', folding: 'lower', limit: 'limit' } },
      lineageDialect: 'postgres',
    };

    // The YugabyteDB mark, as packaged by devicon (MIT).
    const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAxMjggMTI4Ij48cGF0aCBmaWxsPSIjZmY1ZjNiIiBkPSJNMzQuMzA2IDUuODEzYzIuOTQgMCA0LjM3NiAwIDUuNTEuNTY4YTUuMzI0IDUuMzI0IDAgMCAxIDIuMjc0IDIuMjcxYy41NjggMS4xMDIuNTY4IDIuNTczLjU2OCA1LjUxMnYzNi43MWMwIDQuMzQyIDAgNi41NDYtLjkwMiA3Ljg4MmE1LjIxNCA1LjIxNCAwIDAgMS0zLjQ0IDIuMjA1Yy0xLjYwNS4yNjctMy41NzUtLjY2OC03LjUxNi0yLjUwNWwtMTAuMjg4LTQuODFjLTcuNDE3LTMuNDc0LTExLjEyNC01LjIxMi0xMy44NjMtNy44ODRhMjIuNDM1IDIyLjQzNSAwIDAgMS01LjM3OC04LjQxOEMwIDMzLjc3MiAwIDI5LjY5NyAwIDIxLjQ3OXYtNy4zMTVjMC0yLjk0IDAtNC4zNzYuNTY4LTUuNTFBNS4zMjQgNS4zMjQgMCAwIDEgMi44NCA2LjM3OWMxLjEzNi0uNTY3IDIuNjA3LS41NjcgNS41MTItLjU2N1ptODUuMzQzIDBjMi45NCAwIDQuMzc3IDAgNS41MTIuNTY4YTUuMzI0IDUuMzI0IDAgMCAxIDIuMjcxIDIuMjcxYy41NjggMS4xMDIuNTY4IDIuNTczLjU2OCA1LjUxMnY3LjMxNWMwIDguMTgzIDAgMTIuMjkyLTEuMjcgMTUuOWEyMi40MzUgMjIuNDM1IDAgMCAxLTUuMzc3IDguNDE3Yy0yLjcwNiAyLjY3Mi02LjQ0NyA0LjQxLTEzLjg2MiA3Ljg4M0w4NS4zMTIgNjRWMTQuMTY0YzAtMi45NCAwLTQuMzc2LjU2Ny01LjUxYTUuMzI0IDUuMzI0IDAgMCAxIDIuMjcyLTIuMjc0YzEuMTM1LS41NjggMi42MDYtLjU2OCA1LjU0NS0uNTY4Wk04NS4zMTIgNjR2NDkuODM3YzAgMi45NCAwIDQuMzc2LS41NjggNS41MWE1LjMyNCA1LjMyNCAwIDAgMS0yLjI3MSAyLjI3M2MtMS4xMDMuNTY4LTIuNTczLjU2OC01LjUxMi41NjhINTEuMDA3Yy0yLjk0IDAtNC4zNzYgMC01LjUxLS41NjhhNS4zMjQgNS4zMjQgMCAwIDEtMi4yNzMtMi4yNzFjLS41NjctMS4xMDItLjU2Ny0yLjU3My0uNTY3LTUuNTEydi03LjM0OWMwLTguMTgzIDAtMTIuMjkgMS4yNy0xNS44OTlhMjIuNDM1IDIyLjQzNSAwIDAgMSA1LjM3Ny04LjQxOGMyLjcwNS0yLjY3MiA2LjQ0Ni00LjQwOCAxMy44Ni03Ljg1eiIvPjwvc3ZnPgo=';

    const SSL_OPTIONS = [
      { value: "disable", label: "disable (no TLS)" },
      { value: "require", label: "require (encrypted, certificate not checked)" },
      { value: "verify-ca", label: "verify-ca (certificate checked)" },
      { value: "verify-full", label: "verify-full (certificate and host name checked)" },
    ];

    const SERVER_FIELDS = [
      {"name": "host", "label": "Host", "required": true, "helperText": "YugabyteDB Aeon: the cluster host. Docker: localhost"},
      {"name": "port", "label": "Port", "helperText": "YSQL port, 5433 by default"},
      {"name": "database", "label": "Database", "helperText": "yugabyte on a new cluster"},
      {"name": "username", "label": "User", "required": true, "helperText": "yugabyte on a new cluster; admin on YugabyteDB Aeon"},
      {"name": "password", "label": "Password", "type": "password", "helperText": "Empty for yugabyte on a local node"},
    ];

    const emptyConnection = (name) => ({
      ...{
            "type": "yugabytedb",
            "host": "localhost",
            "port": 5433,
            "database": "yugabyte",
            "schema": "public",
            "username": "yugabyte",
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
      type: 'yugabytedb',
      host: String(form.host || '').trim(),
      port: Number(form.port) || 5433,
      database: String(form.database || '').trim() || 'yugabyte',
      schema: String(form.schema || '').trim() || 'public',
      username: String(form.username || '').trim(),
      sslmode: form.sslmode || 'disable',
    });

    // Set by activate: how the form asks the main half for schemas.
    let ipc = null;

    // The add / edit form. It gets the same props as Studio's own forms:
    // `connection` when editing, `duplicateFrom` when copying, `onCancel`.
    const YugabyteDBForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === "yugabytedb" ? saved : {}),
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
              : { severity: 'error', text: "YugabyteDB did not answer." },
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
          const answer = await ipc.invoke("yugabytedb:list-schemas", toSave());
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
          title: "YugabyteDB Connection",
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
              helperText: "YugabyteDB Aeon: require or verify-full. A local node: disable",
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
            accentColor: "#FF5F3B",
            Form: YugabyteDBForm,
            listDetails: (conn) => `${conn.host}:${conn.port || 5433}/${conn.database || 'yugabyte'}`,
            // Set as db-<field>-<connection name> before dbt and Rosetta
            // run (the user name and password come from the keystore).
            envFields: ["dbname", "schema"],
            envFieldValue: (conn, field) => {
              if (field === 'dbname') return conn.database || 'yugabyte';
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
