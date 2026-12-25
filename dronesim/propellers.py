def sideways_lift(climb_loss, draft, blades, across_squared):
    hover_draft = (draft * blades) ** 2
    slowed = (across_squared**2 + 4 * hover_draft**2) ** 0.5 + across_squared + 1e-12
    return climb_loss * blades * (draft * blades - hover_draft * (2 / slowed) ** 0.5)
