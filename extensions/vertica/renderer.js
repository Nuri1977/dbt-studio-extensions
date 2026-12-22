// UI half of the Vertica extension: the tile, form and icon of a
// Vertica connection. A plain script in AMD shape, written without a
// build step so the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.vertica',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js.
    const descriptor = {
      type: 'vertica',
      displayName: 'Vertica',
      aliases: ['vertica-db', 'opentext-vertica'],
      capabilities: { dbt: true },
      sql: { rules: { quote: 'double', folding: 'lower', limit: 'limit' } },
      lineageDialect: 'postgres',
    };

    // The Vertica wordmark on a white tile, so it shows on dark themes too.
    const icon = 'data:image/png;base64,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';

    const SSL_OPTIONS = [
      { value: "disable", label: "disable (no TLS)" },
      { value: "require", label: "require (encrypted, certificate not checked)" },
      { value: "verify-ca", label: "verify-ca (certificate checked)" },
      { value: "verify-full", label: "verify-full (certificate and host name checked)" },
    ];

    const SERVER_FIELDS = [
      {"name": "host", "label": "Host", "required": true, "helperText": "A node of the cluster (any node answers). Docker: localhost"},
      {"name": "port", "label": "Port", "helperText": "5433 by default"},
      {"name": "database", "label": "Database", "helperText": "The database name; VMart on the Community Edition image"},
      {"name": "username", "label": "User", "required": true, "helperText": "dbadmin on a new database"},
      {"name": "password", "label": "Password", "type": "password", "helperText": "Empty for dbadmin on a new Community Edition database"},
    ];

    const emptyConnection = (name) => ({
      ...{
            "type": "vertica",
            "host": "localhost",
            "port": 5433,
            "database": "VMart",
            "schema": "public",
            "username": "dbadmin",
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
      type: 'vertica',
      host: String(form.host || '').trim(),
      port: Number(form.port) || 5433,
      database: String(form.database || '').trim() || 'VMart',
      schema: String(form.schema || '').trim() || 'public',
      username: String(form.username || '').trim(),
      sslmode: form.sslmode || 'disable',
    });

    // Set by activate: how the form asks the main half for schemas.
    let ipc = null;

    // The add / edit form. It gets the same props as Studio's own forms:
    // `connection` when editing, `duplicateFrom` when copying, `onCancel`.
    const VerticaForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === "vertica" ? saved : {}),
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
              : { severity: 'error', text: "Vertica did not answer." },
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
          const answer = await ipc.invoke("vertica:list-schemas", toSave());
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
          title: "Vertica Connection",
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
              helperText: "disable unless the database has TLS set up; then require or verify-full",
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
            "Studio connects on its own (the vertica-nodejs driver is inside the extension). dbt also needs the dbt-vertica adapter (Settings > dbt Core).",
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
            accentColor: "#0A7BC2",
            Form: VerticaForm,
            listDetails: (conn) => `${conn.host}:${conn.port || 5433}/${conn.database || 'VMart'}`,
            // Set as db-<field>-<connection name> before dbt and Rosetta
            // run (the user name and password come from the keystore).
            envFields: ["dbname", "schema"],
            envFieldValue: (conn, field) => {
              if (field === 'dbname') return conn.database || 'VMart';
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
