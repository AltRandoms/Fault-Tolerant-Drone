import torch


def replayed(function, *examples):
    if not examples[0].is_cuda:
        return function
    held = [example.clone() for example in examples]
    function(*held)
    recording = torch.cuda.CUDAGraph()
    with torch.no_grad(), torch.cuda.graph(recording):
        result = function(*held)

    def run(*values):
        for place, value in zip(held, values):
            place.copy_(value)
        recording.replay()
        return result.clone()

    return run
