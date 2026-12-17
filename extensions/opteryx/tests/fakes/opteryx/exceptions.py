class DatasetNotFoundError(Exception):
    def __init__(self, dataset=None, connector=None):
        super().__init__(f"The requested dataset, '{dataset}', could not be found by '{connector}'.")
