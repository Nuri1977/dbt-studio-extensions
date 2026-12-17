import opteryx


class SampleDataConnector:
    def __init__(self, *args, dataset=None, **kwargs):
        self.dataset = dataset

    def source(self):
        return opteryx.SAMPLES[self.dataset]
