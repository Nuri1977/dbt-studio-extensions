{#-
  dbt-timeplus 1.10.2 fills a table model with `insert into <stream> select ...`
  without a column list. Every Proton stream also has the hidden column
  _tp_time, so Proton 3 answers "Number of columns doesn't match". This
  version names the columns. Give a table model an order_by (the adapter
  otherwise orders by a column `id`).
-#}
{% macro timeplus__create_table_as(temporary, relation, sql) -%}
  {%- set schema = adapter.get_select_schema(sql) -%}
  {%- set col_defs = [] -%}
  {%- set col_names = [] -%}
  {%- for c in schema -%}
    {%- do col_defs.append('`' ~ c.name ~ '` ' ~ c.type) -%}
    {%- do col_names.append('`' ~ c.name ~ '`') -%}
  {%- endfor -%}
  {% call statement('create_stream') %}
    create stream if not exists {{ relation.include(database=False) }} (
      {{ col_defs | join(',\n      ') }}
    )
    {%- set eng = engine_value() -%}
    {%- if eng %}
    engine = {{ eng }}
    {%- endif %}
    {{ order_cols(label="order by") }}
    {{ partition_cols(label="partition by") }}
  {% endcall %}
  {% call statement('insert_into_stream') %}
    insert into {{ relation.include(database=False) }} ({{ col_names | join(', ') }})
    {{ sql }}
  {% endcall %}
  {{ return('select 1') }}
{%- endmacro %}
