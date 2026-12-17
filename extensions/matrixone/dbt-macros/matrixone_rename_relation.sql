{#
  MatrixOne fix for dbt-mysql's rename_relation (tables).
  dbt-mysql drops the old relation with `drop ... cascade`, which MatrixOne
  does not accept, and runs `rename table` inside the model's transaction,
  where MatrixOne refuses it. This ends the open transaction, runs the drop
  (without cascade) and the rename with autocommit on. Autocommit stays
  on for the rest of the model, so dbt's later drop of the backup table
  is kept too.
#}
{% macro mysql__rename_relation(from_relation, to_relation) -%}
  {% call statement('matrixone_end_transaction') %}commit{% endcall %}
  {% call statement('matrixone_autocommit_on') %}set autocommit = 1{% endcall %}
  {% call statement('drop_relation') %}
    drop {{ to_relation.type }} if exists {{ to_relation }}
  {% endcall %}
  {% call statement('rename_relation') %}
    rename table {{ from_relation }} to {{ to_relation }}
  {% endcall %}
{% endmacro %}
