import os

import opteryx


class FileConnector:
    def __init__(self, *args, dataset=None, **kwargs):
        self.dataset = dataset

    def source(self):
        if not os.path.isfile(self.dataset):
            raise FileNotFoundError(f"No such file: {self.dataset}")
        if not self.dataset.endswith(".csv"):
            raise ValueError(f"Cannot read {self.dataset}")
        return opteryx.read_csv(self.dataset)
