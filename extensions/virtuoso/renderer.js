// UI half of the OpenLink Virtuoso extension: the tile, form and icon of a
// Virtuoso connection (SQL port). A plain script in AMD shape, written
// without a build step so the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.virtuoso',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js. There is no dbt adapter for Virtuoso,
    // so the connection has no dbt profile.
    const descriptor = {
      type: 'virtuoso',
      displayName: 'OpenLink Virtuoso',
      aliases: ['virtuoso', 'openlink-virtuoso', 'virtuoso-opensource', 'vos'],
      capabilities: { dbt: false },
      sql: { rules: { quote: 'double', folding: 'none', limit: 'top' } },
    };

    const DEFAULT_PORT = 1111;
    const DEFAULT_USER = 'dba';
    const DEFAULT_CATALOG = 'DB';
    const LIST_CHANNEL = 'virtuoso:list-catalogs';

    // A plain mark drawn for this extension (assets/logo.svg), not OpenLink's logo.
    const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAxMjggMTI4Ij48dGl0bGU+T3BlbkxpbmsgVmlydHVvc28gKGV4dGVuc2lvbiBtYXJrKTwvdGl0bGU+PHJlY3QgeD0iNCIgeT0iNCIgd2lkdGg9IjEyMCIgaGVpZ2h0PSIxMjAiIHJ4PSIyNCIgZmlsbD0iIzVCM0E4RSIvPjxjaXJjbGUgY3g9Ijk2IiBjeT0iMzQiIHI9IjkiIGZpbGw9IiNmZmZmZmYiIGZpbGwtb3BhY2l0eT0iMC4zNSIvPjxjaXJjbGUgY3g9IjEwNCIgY3k9IjU4IiByPSI2IiBmaWxsPSIjZmZmZmZmIiBmaWxsLW9wYWNpdHk9IjAuMjUiLz48cGF0aCBkPSJNOTYgMzQgTDEwNCA1OCIgc3Ryb2tlPSIjZmZmZmZmIiBzdHJva2Utb3BhY2l0eT0iMC4zIiBzdHJva2Utd2lkdGg9IjMiLz48dGV4dCB4PSI1OCIgeT0iODQiIGZvbnQtZmFtaWx5PSJBcmlhbCwgSGVsdmV0aWNhLCBzYW5zLXNlcmlmIiBmb250LXNpemU9IjUwIiBmb250LXdlaWdodD0iNzAwIiBmaWxsPSIjZmZmZmZmIiB0ZXh0LWFuY2hvcj0ibWlkZGxlIj5WbzwvdGV4dD48L3N2Zz4K';

    const SERVER_FIELDS = [
      { name: 'host', label: 'Host', required: true, helperText: 'The Virtuoso server. Docker: localhost' },
      { name: 'port', label: 'Port', helperText: 'Its SQL port (ServerPort in virtuoso.ini): 1111 by default. Not the HTTP port 8890' },
      { name: 'username', label: 'User', helperText: 'A Virtuoso SQL user, such as dba' },
      { name: 'password', label: 'Password', type: 'password' },
    ];

    const ADVANCED_FIELDS = [
      {
        name: 'treeCatalogs',
        label: 'Catalogs in the Data tree',
        helperText:
          'Optional: catalog names separated by commas, or * for all. Schemas then show as catalog.owner. Empty: the connection\'s catalog, with owners as schemas',
      },
      {
        name: 'driverJar',
        label: 'JDBC driver jar',
        helperText:
          'Optional: another Virtuoso JDBC driver (virtjdbc4_3.jar or virtjdbc4_2.jar). Empty: the driver inside the extension (3.123)',
      },
      {
        name: 'javaPath',
        label: 'Java executable',
        helperText: 'Optional: a java program or a JDK/JRE folder (Java 11 or later). Empty: JAVA_HOME, then java on PATH',
      },
      {
        name: 'queryTimeout',
        label: 'Query timeout (seconds)',
        helperText: 'Optional: a statement that runs longer is cancelled on the server. Empty or 0: none',
      },
      {
        name: 'attributes',
        label: 'URL attributes',
        helperText: 'Optional: KEY or KEY=VALUE separated by ;, added to the JDBC URL (jdbc:virtuoso://host:port/KEY=VALUE), such as SSL for a TLS port',
      },
    ];

    const emptyConnection = (name) => ({
      type: 'virtuoso',
      name: name || '',
      host: 'localhost',
      port: DEFAULT_PORT,
      catalog: DEFAULT_CATALOG,
      username: DEFAULT_USER,
      password: '',
      treeCatalogs: '',
      systemTables: false,
      driverJar: '',
      javaPath: '',
      queryTimeout: '',
      attributes: '',
    });

    // What is saved: trimmed text, numbers as numbers, defaults filled in.
    const normalize = (form) => {
      const seconds = Number(form.queryTimeout);
      return {
        ...form,
        type: 'virtuoso',
        host: String(form.host || '').trim(),
        port: Number(form.port) || DEFAULT_PORT,
        catalog: String(form.catalog || '').trim() || DEFAULT_CATALOG,
        username: String(form.username || '').trim(),
        treeCatalogs: String(form.treeCatalogs || '').trim(),
        systemTables: form.systemTables === true,
        driverJar: String(form.driverJar || '').trim(),
        javaPath: String(form.javaPath || '').trim(),
        queryTimeout: Number.isInteger(seconds) && seconds > 0 ? seconds : '',
        attributes: String(form.attributes || '').trim(),
      };
    };

    // Puts the login in Studio's keystore (db-user-<name>,
    // db-password-<name>), the way Studio's own forms do on save. An empty
    // value is removed.
    const storeLogin = async (secure, conn) => {
      if (!secure) return;
      const name = conn.name;
      const put = async (value, set, remove) => {
        const text = value == null ? '' : String(value);
        if (text && set) await set(text, name);
        else if (!text && remove) await remove(name);
      };
      await put(conn.username, secure.setDatabaseUsername, secure.deleteDatabaseUsername);
      await put(conn.password, secure.setDatabasePassword, secure.deleteDatabasePassword);
    };

    // Set by activate: how the form asks the main half for catalogs.
    let ipc = null;

    // The add / edit form. It gets the same props as Studio's own forms:
    // `connection` when editing, `duplicateFrom` when copying, `onCancel`.
    const VirtuosoForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === 'virtuoso' ? saved : {}),
        // A copy starts without a name.
        name: connection ? connection.connection.name : suggestedName || '',
      }));
      const [status, setStatus] = React.useState(null);
      const [choices, setChoices] = React.useState([]);
      const [listing, setListing] = React.useState(false);
      const [showAdvanced, setShowAdvanced] = React.useState(false);
      const [isStoring, setIsStoring] = React.useState(false);

      // Studio's keystore. Missing on Studio builds without it.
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
          setStatus(ok === true ? { severity: 'success', text: 'Connected.' } : { severity: 'error', text: 'Virtuoso did not answer.' }),
        onError: (error) => setStatus({ severity: 'error', text: `Test failed: ${(error && error.message) || error}` }),
      });

      const change = (field, value) => {
        setStatus(null);
        setForm((previous) => ({ ...previous, [field]: value }));
      };
      const set = (field) => (event) => {
        const { type: inputType, checked, value } = event.target;
        change(field, inputType === 'checkbox' ? checked : value);
      };

      const toSave = () => normalize(form);

      const save = async (event) => {
        if (event && event.preventDefault) event.preventDefault();
        if (!nameCheck.isValid) {
          setStatus({ severity: 'error', text: nameCheck.message });
          return;
        }
        const toStore = toSave();
        setIsStoring(true);
        try {
          await storeLogin(secure, toStore);
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not store the login: ${(error && error.message) || error}` });
          return;
        } finally {
          setIsStoring(false);
        }
        if (connection) update({ connection: { id: connection.id, connection: toStore } });
        else create({ connection: toStore });
      };

      // Asks the main half for the server's catalogs.
      const listChoices = async () => {
        if (!ipc) return;
        setListing(true);
        setStatus(null);
        try {
          const answer = await ipc.invoke(LIST_CHANNEL, toSave());
          if (!answer || !answer.ok) {
            setStatus({ severity: 'error', text: `Could not list catalogs: ${(answer && answer.error) || 'no answer'}` });
          } else {
            setChoices(answer.items);
          }
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not list catalogs: ${(error && error.message) || error}` });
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

      const ready = Boolean(String(form.host || '').trim());
      const current = form.catalog || '';
      const pickerChoices = choices.includes(current) || !current ? choices : [current, ...choices];
      const pickerHelp = 'The catalog (qualifier) that one- and two-part names are looked up in, such as DB or Demo. "List catalogs" reads them from the server';

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: 'OpenLink Virtuoso Connection',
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
            { key: 'catalog-row', sx: { display: 'flex', gap: 1, alignItems: 'flex-start' } },
            pickerChoices.length
              ? h(
                  Mui.TextField,
                  {
                    key: 'catalog',
                    select: true,
                    label: 'Catalog',
                    value: current,
                    onChange: set('catalog'),
                    size: 'small',
                    sx: { flex: 1 },
                    helperText: pickerHelp,
                  },
                  ...pickerChoices.map((item) => h(Mui.MenuItem, { key: item, value: item }, item)),
                )
              : h(Mui.TextField, {
                  key: 'catalog',
                  label: 'Catalog',
                  value: current,
                  onChange: set('catalog'),
                  size: 'small',
                  sx: { flex: 1 },
                  helperText: pickerHelp,
                }),
            h(
              Mui.Button,
              {
                key: 'list-catalogs',
                type: 'button',
                size: 'small',
                variant: 'outlined',
                onClick: listChoices,
                disabled: !ipc || listing || !ready,
                sx: { mt: 0.5, whiteSpace: 'nowrap' },
              },
              listing ? 'Listing...' : 'List catalogs',
            ),
          ),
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
            ? [
                ...ADVANCED_FIELDS.map(renderField),
                h(Mui.FormControlLabel, {
                  key: 'systemTables',
                  label: 'Show system tables in the Data tree (SYS_*, RDF_QUAD and the like)',
                  control: h(Mui.Checkbox, { checked: form.systemTables === true, onChange: set('systemTables'), size: 'small' }),
                }),
              ]
            : []),
          h(
            Mui.Alert,
            { key: 'driver-note', severity: 'info' },
            'Virtuoso\'s SQL port speaks OpenLink\'s own protocol, so Studio runs a small helper with OpenLink\'s Virtuoso JDBC driver (both inside the extension) on your Java 11 or later. Queries are Virtuoso SQL (SELECT TOP n, no LIMIT); a statement that starts with SPARQL is a SPARQL query, such as SPARQL SELECT ?s ?p ?o WHERE { ?s ?p ?o } LIMIT 10. Stop cancels the statement on the server. There is no dbt adapter for Virtuoso, so this connection has no dbt profile.',
          ),
          status && h(Mui.Alert, { key: 'status', severity: status.severity }, status.text),
          h(
            Mui.Button,
            {
              key: 'test',
              type: 'button',
              variant: 'contained',
              onClick: () => test(toSave()),
              disabled: isTesting || !ready,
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
            accentColor: '#5B3A8E',
            Form: VirtuosoForm,
            listDetails: (conn) => `${conn.host}:${conn.port || DEFAULT_PORT}/${conn.catalog || DEFAULT_CATALOG}`,
            // No dbt profile and no Rosetta: nothing is set before a dbt or
            // Rosetta command.
            envFields: [],
            envFieldValue: () => '',
          },
        });
      },
      deactivate() {
        ipc = null;
      },
      // For the tests.
      internals: { storeLogin, emptyConnection, normalize, SERVER_FIELDS, ADVANCED_FIELDS },
    };
  },
);
