import sys
from app.main import app

interviews, supervisor = app.state.interviews, app.state.supervisor
if len(sys.argv) == 1:
    print(supervisor.graph.get_graph().draw_mermaid())
    print(interviews.graph.get_graph().draw_mermaid())
else:
    config = interviews.config(sys.argv[1])
    for s in reversed(list(interviews.graph.get_state_history(config))):
        print(s.metadata["step"], "next:", s.next)
interviews.checkpoints.close()