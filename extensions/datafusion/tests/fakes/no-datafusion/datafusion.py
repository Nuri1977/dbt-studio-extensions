"""Stands in for a Python without DataFusion: importing it fails the way a
missing package does, so the tests do not depend on what the computer has."""
raise ImportError("No module named 'datafusion'")
