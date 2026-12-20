permit (principal in Aashray::Role::"coordinator", action, resource);

permit (principal in Aashray::Role::"volunteer",
        action in [Aashray::Action::"claimBundle", Aashray::Action::"listMatches",
                   Aashray::Action::"viewInventory", Aashray::Action::"viewMap",
                   Aashray::Action::"viewPlan", Aashray::Action::"planOnRoute"], resource);

permit (principal in Aashray::Role::"volunteer",
        action in [Aashray::Action::"pickupClaim", Aashray::Action::"deliverClaim",
                   Aashray::Action::"releaseClaim", Aashray::Action::"shareLocation"], resource)
when { resource has volunteer && resource.volunteer == principal };

permit (principal in Aashray::Role::"shelter",
        action in [Aashray::Action::"createRequest", Aashray::Action::"updateRequest"], resource)
when { resource has shelter_id && principal has shelter_id &&
       resource.shelter_id == principal.shelter_id };

permit (principal in Aashray::Role::"shelter",
        action in [Aashray::Action::"viewInventory", Aashray::Action::"viewMap"], resource);
