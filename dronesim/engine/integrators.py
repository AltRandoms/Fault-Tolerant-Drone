def euler(motion, state, dt):
    return state + dt * motion(state)


def rk4(motion, state, dt):
    start = motion(state)
    middle = motion(state + dt / 2 * start)
    middle_again = motion(state + dt / 2 * middle)
    end = motion(state + dt * middle_again)
    return state + dt / 6 * (start + 2 * middle + 2 * middle_again + end)
