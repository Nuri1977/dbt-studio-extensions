// UI half of the Firebolt extension: the tile, form and icon of a
// Firebolt connection. A plain script in AMD shape, written without a
// build step so the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.firebolt',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js.
    const descriptor = {
      type: 'firebolt',
      displayName: 'Firebolt',
      aliases: ['firebolt-core', 'fb'],
      capabilities: { dbt: true },
      sql: { rules: { quote: 'double', folding: 'lower', limit: 'limit' } },
      lineageDialect: 'postgres',
    };

    // A plain FB lettermark in Firebolt red (not Firebolt's own logo).
    const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCA2NCA2NCI+PHRpdGxlPkZpcmVib2x0PC90aXRsZT48cmVjdCB3aWR0aD0iNjQiIGhlaWdodD0iNjQiIHJ4PSIxNCIgZmlsbD0iI0Y3MkEzMCIvPjx0ZXh0IHg9IjMyIiB5PSI0MiIgdGV4dC1hbmNob3I9Im1pZGRsZSIgZm9udC1mYW1pbHk9IkhlbHZldGljYSwgQXJpYWwsIHNhbnMtc2VyaWYiIGZvbnQtc2l6ZT0iMjYiIGZvbnQtd2VpZ2h0PSI3MDAiIGZpbGw9IiNGRkZGRkYiPkZCPC90ZXh0Pjwvc3ZnPgo=';

    // Firebolt Core (free, self-hosted, no login) or Firebolt Cloud (a
    // service account's client ID and secret).
    const CORE_FIELDS = [
      {"name": "host", "label": "Host", "required": true, "helperText": "Where Firebolt Core runs: localhost for the Docker image"},
      {"name": "port", "label": "Port", "helperText": "Firebolt Core's HTTP port: 3473"},
    ];
    const CLOUD_FIELDS = [
      {"name": "account", "label": "Account", "required": true, "helperText": "The account name, as in the Firebolt console"},
      {"name": "username", "label": "Client ID", "required": true, "helperText": "A service account's client ID (Govern > Service accounts)"},
      {"name": "password", "label": "Client secret", "type": "password", "helperText": "The service account's secret"},
      {"name": "engine", "label": "Engine", "helperText": "The engine that runs queries. Empty: the system engine (metadata only)"},
    ];
    const fieldsOf = (form) => (form.mode === 'cloud' ? CLOUD_FIELDS : CORE_FIELDS);

    const emptyConnection = (name) => ({
      ...{
            "type": "firebolt",
            "mode": "core",
            "host": "localhost",
            "port": 3473,
            "secure": false,
            "trustServerCertificate": false,
            "account": "",
            "engine": "",
            "username": "",
            "password": "",
            "database": "firebolt",
            "schema": "public"
      },
      name: name || '',
    });

    // Puts the login and the env fields where Studio reads them before a dbt
    // or Rosetta command runs (its keystore: db-user-<name>,
    // db-password-<name>, db-<field>-<name>), the way Studio's own forms do
    // on save. An empty value is removed. For Cloud the user is the client
    // ID and the password the client secret.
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
    const normalize = (form) => {
      const cloud = form.mode === 'cloud';
      const saved = {
        ...form,
        type: 'firebolt',
        mode: cloud ? 'cloud' : 'core',
        host: cloud ? '' : String(form.host || '').trim(),
        port: cloud ? undefined : Number(form.port) || 3473,
        secure: !cloud && Boolean(form.secure),
        trustServerCertificate: !cloud && Boolean(form.secure && form.trustServerCertificate),
        account: cloud ? String(form.account || '').trim() : '',
        engine: cloud ? String(form.engine || '').trim() : '',
        username: cloud ? String(form.username || '').trim() : '',
        password: cloud ? form.password || '' : '',
        database: String(form.database || '').trim() || (cloud ? '' : 'firebolt'),
        schema: String(form.schema || '').trim() || 'public',
      };
      if (cloud) delete saved.port;
      return saved;
    };

    // Set by activate: how the form asks the main half for databases.
    let ipc = null;

    // The add / edit form. It gets the same props as Studio's own forms:
    // `connection` when editing, `duplicateFrom` when copying, `onCancel`.
    const FireboltForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === "firebolt" ? saved : {}),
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
              : { severity: 'error', text: "Firebolt did not answer." },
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
          if (field === 'secure' && !checked) next.trustServerCertificate = false;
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
          const answer = await ipc.invoke("firebolt:list-databases", toSave());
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

      const required = fieldsOf(form).every((spec) => !spec.required || String(form[spec.name] || '').trim());
      const current = form["database"];
      const pickerChoices = choices.includes(current) || !current ? choices : [current, ...choices];
      const pickerHelp = form.mode === 'cloud' ? "The database the engine works in" : "firebolt if empty (Firebolt Core's own database)";

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: "Firebolt Connection",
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
          h(
            Mui.TextField,
            {
              key: 'mode',
              select: true,
              label: 'Firebolt',
              value: form.mode === 'cloud' ? 'cloud' : 'core',
              onChange: set('mode'),
              size: 'small',
              helperText: 'Core: the free self-hosted engine (no login). Cloud: an account at firebolt.io',
            },
            h(Mui.MenuItem, { key: 'core', value: 'core' }, 'Firebolt Core'),
            h(Mui.MenuItem, { key: 'cloud', value: 'cloud' }, 'Firebolt Cloud'),
          ),
          ...fieldsOf(form).map(renderField),
          form.mode !== 'cloud' && h(Mui.FormControlLabel, {
            key: "secure",
            label: "Use HTTPS (TLS)",
            control: h(Mui.Checkbox, { checked: Boolean(form["secure"]), onChange: toggle("secure"), size: 'small' }),
          }),
          form.mode !== 'cloud' && form["secure"] &&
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
          renderField({ name: 'schema', label: 'Schema', helperText: 'public if empty. Unqualified names look here first, and dbt builds models here' }),
          h(
            Mui.Alert,
            { key: 'driver-note', severity: 'info' },
            "Studio connects on its own over Firebolt's HTTP API. dbt also needs the dbt-firebolt adapter (Settings > dbt Core); with Firebolt Core it reaches only a Core on this computer's port 3473.",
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
            accentColor: "#F72A30",
            Form: FireboltForm,
            listDetails: (conn) =>
              conn.mode === 'cloud'
                ? `${conn.account}/${conn.engine || 'system'}/${conn.database || ''}`
                : `${conn.secure ? 'https' : 'http'}://${conn.host}:${conn.port || 3473}/${conn.database || 'firebolt'}`,
            // Set as db-<field>-<connection name> before dbt and Rosetta
            // run (the user name and password come from the keystore).
            envFields: ["dbname", "schema"],
            envFieldValue: (conn, field) =>
              field === 'dbname'
                ? conn.database || (conn.mode === 'cloud' ? '' : 'firebolt')
                : field === 'schema'
                  ? conn.schema || 'public'
                  : '',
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
