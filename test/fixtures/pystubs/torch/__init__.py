"""Test stub: just enough of torch for tools/t5_server.py (the real library is not needed to test the server logic)."""
import contextlib


class _Cuda:
    @staticmethod
    def is_available():
        return False


class backends:  # no "mps"
    pass


cuda = _Cuda()


@contextlib.contextmanager
def inference_mode():
    yield
