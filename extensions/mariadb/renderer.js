// UI half of the MariaDB extension: the tile, form and icon of a
// MariaDB connection. A plain script in AMD shape, written without a
// build step so the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.mariadb',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js.
    const descriptor = {
      type: 'mariadb',
      displayName: 'MariaDB',
      aliases: ['maria'],
      capabilities: { dbt: true },
      sql: { rules: { quote: 'backtick', folding: 'none', limit: 'limit' } },
      lineageDialect: 'mysql',
    };

    // The MariaDB sea lion logo, as packaged by devicon (MIT).
    const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAxMjggMTI4Ij48cGF0aCBmaWxsPSIjMDAzNTQ1IiBkPSJNMTI3LjQwMyAyMi43NjdhMS44MjQgMS44MjQgMCAwIDAtMS4yNC0uNDE0Yy0xLjIzNiAwLTIuODMzLjgzOC0zLjY5MyAxLjI4N2wtLjM0LjE3NWExMS43MjEgMTEuNzIxIDAgMCAxLTQuNjEyIDEuMTYgNjQuNzU2IDY0Ljc1NiAwIDAgMC00Ljg5Ni4zNGMtMTAuOTEgMS4xMjEtMTUuNzc3IDkuNDg0LTIwLjQ2NCAxNy41Ny0yLjU1MiA0LjM5OS01LjE4OCA4Ljk2OS04LjgwMiAxMi40Ni0uNzQ3LjcyNC0xLjU0MSAxLjQtMi4zNzggMi4wMi0zLjc0IDIuNzgtOC40MzUgNC43NjUtMTIuMDg4IDYuMTctMy41MTggMS4zNDUtNy4zNTkgMi41NTMtMTEuMDY2IDMuNzIyLTMuNCAxLjA3LTYuNjA5IDIuMDgyLTkuNTYgMy4xNzgtMS4xNDQuNDIyLTIuMjk5LjgyMy0zLjQ1OSAxLjIwNS0yLjY4OC44NzItNC42MjYgMS41NC03LjQ1OCAzLjQ5YTQ3Ljk0OSA0Ny45NDkgMCAwIDAtMi45NjMgMi4xODMgMzEuMjU1IDMxLjI1NSAwIDAgMC01LjkxMyA2LjIyNyAzNi43NjcgMzYuNzY3IDAgMCAxLTQuOTY2IDUuOTYxYy0uNTk4LjU4NC0xLjY1OS44NzItMy4yNDguODcyLTEuODYgMC00LjExNS0uMzg0LTYuNTAxLS43OS0yLjQ2Mi0uNDM1LTUuMDA2LS44NS03LjE4OC0uODUtMS43NzEgMC0zLjEzLjI5LTQuMTQxLjg3MyAwIDAtMS43MDguOTk1LTIuNDI3IDIuMjgybC43MDcuMzJhMTQuNDkzIDE0LjQ5MyAwIDAgMSAzLjAyIDIuMTgxIDE1LjE1MyAxNS4xNTMgMCAwIDAgMy4xNDEgMi4yMzRjLjM2NS4xMzQuNjk1LjM0NC45Ny42MTYtLjI5Ni40MzYtLjczNC45OTktMS4xOTMgMS42LTIuNTE3IDMuMjk2LTMuOTg3IDUuMzc3LTMuMTQ1IDYuNTExLjQwNC4yMS44NTUuMzEyIDEuMzEuMjk3IDUuNDkgMCA4LjQ0LTEuNDI2IDEyLjE3LTMuMjMzIDEuMDgyLS41MjIgMi4xODItMS4wNiAzLjQ5MS0xLjYxNSAyLjE4Mi0uOTQ2IDQuNTMxLTIuNDU2IDcuMDIyLTQuMDU0IDMuMjYtMi4xMjQgNi42NjgtNC4zMDYgOS45NzYtNS4zNThhMjcuMTg4IDI3LjE4OCAwIDAgMSA4LjM5MS0xLjE3OWMzLjQ5MiAwIDcuMTY3LjQ2NiAxMC43MS45MiAyLjY0MS4zNDIgNS4zNzcuNjkgOC4wNi44NTJhNTAuMjcgNTAuMjcgMCAwIDAgMi45NDYuMDkyIDM0LjEyNyAzNC4xMjcgMCAwIDAgMy43NTctLjE5NmwuMy0uMTA1YzEuODgzLTEuMTU4IDIuNzY1LTMuNjQgMy42MTgtNi4wNC41NTEtMS41NDYgMS4wMTQtMi45MzMgMS43NDctMy44MTQuMDQzLS4wNDMuMDktLjA4Mi4xNC0uMTE3YS4xNzUuMTc1IDAgMCAxIC4yMTMuMDM0di4wN2MtLjQzNSA5LjM4Ny00LjIxNSAxNS4zNDgtOC4wMzggMjAuNjQ2bC0yLjU1MiAyLjczNnMzLjU3MyAwIDUuNjA3LS43ODZjNy40Mi0yLjIxNyAxMy4wMTgtNy4xMDQgMTcuMDkzLTE0Ljg5OWE2My41ODMgNjMuNTgzIDAgMCAwIDIuNjkzLTYuMTVjLjA3LS4xNzIuNzEyLS40OTYuNjUuNDA3LS4wMjEuMjY3LS4wNC41NjMtLjA2MS44NzQgMCAuMTgyIDAgLjM3LS4wMzUuNTU4LS4xMDQgMS4zMS0uNDE0IDQuMDc2LS40MTQgNC4wNzZsMi4yOS0xLjIyN2M1LjUyNS0zLjQ5IDkuNzg0LTEwLjUzMyAxMy4wMTUtMjEuNDkxIDEuMzQ0LTQuNTY2IDIuMzMtOS4xIDMuMTk3LTEzLjA5MyAxLjAzOS00LjgwMSAxLjkzNS04LjkxNSAyLjk2LTEwLjUxMiAxLjYxLTIuNTA2IDQuMDY3LTQuMiA2LjQ0NS01Ljg0NC4zMjMtLjIyMi42NS0uNDM3Ljk3LS42NzMgMi45ODgtMi4wOTggNS45Ni00LjUyIDYuNjE2LTkuMDM3di0uMWMuNDc0LTMuMzcuMDczLTQuMjI4LS4zODQtNC42MjF6Ii8+PC9zdmc+Cg==';

    const SERVER_FIELDS = [
      {"name": "host", "label": "Host", "required": true, "helperText": "The server name or address. Docker: localhost"},
      {"name": "port", "label": "Port", "helperText": "3306 by default"},
      {"name": "username", "label": "User", "required": true, "helperText": "root on a new server"},
      {"name": "password", "label": "Password", "type": "password", "helperText": "The user’s password (mysql_native_password)"},
    ];

    const emptyConnection = (name) => ({
      ...{
            "type": "mariadb",
            "host": "localhost",
            "port": 3306,
            "username": "root",
            "password": "",
            "database": "",
            "ssl": false,
            "trustServerCertificate": false
      },
      name: name || '',
    });

    // Puts the login and the env fields where Studio reads them before a dbt
    // or Rosetta command runs (its keystore: db-user-<name>,
    // db-password-<name>, db-<field>-<name>), the way Studio's own forms do
    // on save. An empty value is removed.
    // MariaDB has no schemas inside a database: dbname and schema are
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
      type: 'mariadb',
      host: String(form.host || '').trim(),
      port: Number(form.port) || 3306,
      username: String(form.username || '').trim(),
      database: String(form.database || '').trim(),
      ssl: Boolean(form.ssl),
      trustServerCertificate: Boolean(form.ssl && form.trustServerCertificate),
    });

    // Set by activate: how the form asks the main half for databases.
    let ipc = null;

    // The add / edit form. It gets the same props as Studio's own forms:
    // `connection` when editing, `duplicateFrom` when copying, `onCancel`.
    const MariaDBForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === "mariadb" ? saved : {}),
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
              : { severity: 'error', text: "MariaDB did not answer." },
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
          if (field === 'ssl' && !checked) next.trustServerCertificate = false;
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
          const answer = await ipc.invoke("mariadb:list-databases", toSave());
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
      const pickerHelp = "MariaDB has no schemas inside a database: dbt builds models here";

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: "MariaDB Connection",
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
                    required: true,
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
                  required: true,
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
          h(Mui.FormControlLabel, {
            key: "ssl",
            label: "Use TLS",
            control: h(Mui.Checkbox, { checked: Boolean(form["ssl"]), onChange: toggle("ssl"), size: 'small' }),
          }),
          form["ssl"] &&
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
            Mui.Alert,
            { key: 'driver-note', severity: 'info' },
            "Studio connects on its own (the driver is inside the extension). dbt also needs the dbt-mysql adapter (Settings > dbt Core).",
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
            accentColor: "#C0765A",
            Form: MariaDBForm,
            listDetails: (conn) => `${conn.host}:${conn.port || 3306}/${conn.database || ''}`,
            // Set as db-<field>-<connection name> before dbt and Rosetta
            // run (the user name and password come from the keystore).
            envFields: ["dbname", "schema"],
            envFieldValue: (conn, field) => (field === 'dbname' || field === 'schema' ? conn.database || '' : ''),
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
